// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title CardMarket
/// @notice Escrow marketplace for VaultCards: fixed-price sales and 1:1 swaps.
/// @dev Listed/offered tokens are held by this contract. Sale proceeds use pull payments (`withdraw`).
contract CardMarket is ReentrancyGuard {
    struct Listing {
        address seller;
        uint256 price;
    }

    struct SwapOffer {
        address offerer;
        uint256 offeredId;
        uint256 wantedId;
    }

    /// @notice The VaultCards token contract.
    IERC721 public immutable cards;
    /// @notice Active fixed-price listings by token id (seller == 0 means none).
    mapping(uint256 => Listing) public listings;
    /// @notice Active swap offers by offer id (offerer == 0 means none).
    mapping(uint256 => SwapOffer) public swapOffers;
    /// @notice Number of swap offers ever created; ids run from 1.
    uint256 public offerCount;
    /// @notice ETH owed to sellers, claimable via `withdraw`.
    mapping(address => uint256) public pending;

    event Listed(uint256 indexed tokenId, address indexed seller, uint256 price);
    event Cancelled(uint256 indexed tokenId, address indexed seller);
    event Sold(uint256 indexed tokenId, address indexed seller, address indexed buyer, uint256 price);
    event Withdrawn(address indexed account, uint256 amount);
    event SwapOffered(uint256 indexed offerId, address indexed offerer, uint256 offeredId, uint256 wantedId);
    event SwapAccepted(uint256 indexed offerId, address indexed accepter);
    event SwapCancelled(uint256 indexed offerId);

    error NotTokenOwner(uint256 tokenId);
    error NotSeller(uint256 tokenId);
    error NotListed(uint256 tokenId);
    error ZeroPrice();
    error WrongPrice(uint256 expected, uint256 sent);
    error NothingToWithdraw();
    error TransferFailed();
    error NoSuchOffer(uint256 offerId);
    error NotOfferer(uint256 offerId);
    error SameToken();

    constructor(IERC721 cards_) {
        cards = cards_;
    }

    /// @notice List a token for sale; the token moves into this contract's custody.
    /// @dev Caller must own the token and have approved this contract.
    /// @param tokenId Token to sell.
    /// @param price Price in wei (> 0).
    function list(uint256 tokenId, uint256 price) external {
        if (price == 0) revert ZeroPrice();
        if (cards.ownerOf(tokenId) != msg.sender) revert NotTokenOwner(tokenId);
        listings[tokenId] = Listing(msg.sender, price);
        emit Listed(tokenId, msg.sender, price);
        cards.transferFrom(msg.sender, address(this), tokenId);
    }

    /// @notice Cancel your listing and get the token back.
    /// @param tokenId Listed token.
    function cancel(uint256 tokenId) external {
        if (listings[tokenId].seller != msg.sender) revert NotSeller(tokenId);
        delete listings[tokenId];
        emit Cancelled(tokenId, msg.sender);
        cards.safeTransferFrom(address(this), msg.sender, tokenId);
    }

    /// @notice Buy a listed token by paying exactly its price. Proceeds are credited to the seller.
    /// @param tokenId Listed token.
    function buy(uint256 tokenId) external payable nonReentrant {
        Listing memory l = listings[tokenId];
        if (l.seller == address(0)) revert NotListed(tokenId);
        if (msg.value != l.price) revert WrongPrice(l.price, msg.value);
        delete listings[tokenId];
        pending[l.seller] += msg.value;
        emit Sold(tokenId, l.seller, msg.sender, msg.value);
        cards.safeTransferFrom(address(this), msg.sender, tokenId);
    }

    /// @notice Withdraw all ETH owed to the caller from sales.
    function withdraw() external nonReentrant {
        uint256 amount = pending[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        pending[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);
        (bool ok, ) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Offer one of your tokens in exchange for another specific token. Yours goes into escrow.
    /// @param offeredId Token you give (must own and have approved this contract).
    /// @param wantedId Token you want in return.
    /// @return offerId Id of the new offer.
    function offerSwap(uint256 offeredId, uint256 wantedId) external returns (uint256 offerId) {
        if (offeredId == wantedId) revert SameToken();
        if (cards.ownerOf(offeredId) != msg.sender) revert NotTokenOwner(offeredId);
        cards.ownerOf(wantedId); // reverts if the wanted token does not exist
        offerId = ++offerCount;
        swapOffers[offerId] = SwapOffer(msg.sender, offeredId, wantedId);
        emit SwapOffered(offerId, msg.sender, offeredId, wantedId);
        cards.transferFrom(msg.sender, address(this), offeredId);
    }

    /// @notice Accept a swap offer for a token you own. Both tokens pass through escrow atomically.
    /// @dev Caller must have approved this contract for the wanted token.
    /// @param offerId Offer to accept.
    function acceptSwap(uint256 offerId) external nonReentrant {
        SwapOffer memory o = swapOffers[offerId];
        if (o.offerer == address(0)) revert NoSuchOffer(offerId);
        if (cards.ownerOf(o.wantedId) != msg.sender) revert NotTokenOwner(o.wantedId);
        delete swapOffers[offerId];
        emit SwapAccepted(offerId, msg.sender);
        cards.transferFrom(msg.sender, address(this), o.wantedId);
        cards.safeTransferFrom(address(this), msg.sender, o.offeredId);
        cards.safeTransferFrom(address(this), o.offerer, o.wantedId);
    }

    /// @notice Withdraw your swap offer and get your token back.
    /// @param offerId Your offer.
    function cancelSwap(uint256 offerId) external {
        SwapOffer memory o = swapOffers[offerId];
        if (o.offerer == address(0)) revert NoSuchOffer(offerId);
        if (o.offerer != msg.sender) revert NotOfferer(offerId);
        delete swapOffers[offerId];
        emit SwapCancelled(offerId);
        cards.safeTransferFrom(address(this), msg.sender, o.offeredId);
    }
}
