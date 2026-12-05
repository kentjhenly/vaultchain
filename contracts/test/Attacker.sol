// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {VaultCards} from "../VaultCards.sol";
import {CardMarket} from "../CardMarket.sol";

/// @notice Test-only contract that tries to re-enter CardMarket during buy and withdraw.
contract Attacker is IERC721Receiver {
    VaultCards public immutable cards;
    CardMarket public immutable market;
    uint256 private reenterBuyId;
    bool private reenterWithdraw;

    constructor(VaultCards cards_, CardMarket market_) {
        cards = cards_;
        market = market_;
    }

    /// @notice Buy `id`, and while receiving it try to buy `reenterId` too.
    function attackBuy(uint256 id, uint256 reenterId) external payable {
        reenterBuyId = reenterId;
        market.buy{value: msg.value}(id);
    }

    /// @notice Submit and later list a card so the attacker can earn proceeds.
    function submit(bytes32 certId) external {
        cards.submitCard(certId, "");
    }

    /// @notice List a card owned by this contract.
    function list(uint256 id, uint256 price) external {
        cards.approve(address(market), id);
        market.list(id, price);
    }

    /// @notice Withdraw proceeds and try to withdraw again from `receive`.
    function attackWithdraw() external {
        reenterWithdraw = true;
        market.withdraw();
    }

    /// @inheritdoc IERC721Receiver
    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4) {
        if (reenterBuyId != 0) {
            uint256 id = reenterBuyId;
            reenterBuyId = 0;
            market.buy(id);
        }
        return IERC721Receiver.onERC721Received.selector;
    }

    /// @notice Receives withdrawn proceeds; re-enters `withdraw` once when armed.
    receive() external payable {
        if (reenterWithdraw) {
            reenterWithdraw = false;
            market.withdraw();
        }
    }
}
