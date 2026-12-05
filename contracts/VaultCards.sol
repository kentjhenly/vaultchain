// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title VaultCards
/// @notice ERC-721 tokens backed by physical graded cards held in a (simulated) vault.
/// @dev Custody state machine: Submitted -> Vaulted <-> Listed -> Redeemed (Rejected is terminal).
///      Listed/Vaulted are derived in `_update` from whether the market contract holds the token.
contract VaultCards is ERC721, AccessControl {
    bytes32 public constant VAULT_OPERATOR_ROLE = keccak256("VAULT_OPERATOR_ROLE");

    enum State { None, Submitted, Vaulted, Listed, Redeemed, Rejected }

    struct Card {
        bytes32 certId;
        address depositor;
        State state;
        string metadataURI;
    }

    /// @notice Card data by card id (card id == token id once minted).
    mapping(uint256 => Card) public cards;
    /// @notice True once a grading certificate id has been submitted.
    mapping(bytes32 => bool) public usedCert;
    /// @notice Number of cards ever submitted; ids run from 1 to cardCount.
    uint256 public cardCount;
    /// @notice The escrow marketplace; tokens it holds are `Listed`.
    address public market;

    event CardSubmitted(uint256 indexed cardId, address indexed depositor, bytes32 certId, string metadataURI);
    event CardVaulted(uint256 indexed cardId, address indexed owner, address indexed operator);
    event CardRejected(uint256 indexed cardId, address indexed operator);
    event CardListed(uint256 indexed cardId, address indexed from);
    event CardDelisted(uint256 indexed cardId, address indexed to);
    event CardRedeemed(uint256 indexed cardId, address indexed owner);
    event MarketSet(address indexed market);

    error CertAlreadyUsed(bytes32 certId);
    error EmptyCertId();
    error InvalidState(uint256 cardId, State current);
    error NotTokenOwner(uint256 tokenId);
    error MarketAlreadySet();
    error ZeroAddress();
    error DirectTransferToMarket(uint256 tokenId);

    constructor(address admin) ERC721("Vaultchain Card", "VCARD") {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    /// @notice Set the marketplace contract. Can only be done once, by the admin.
    /// @param market_ Address of the deployed CardMarket.
    function setMarket(address market_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (market != address(0)) revert MarketAlreadySet();
        if (market_ == address(0)) revert ZeroAddress();
        market = market_;
        emit MarketSet(market_);
    }

    /// @notice Declare a physical card sent to the vault. No token is minted yet.
    /// @param certId Grading certificate number (unique per physical card).
    /// @param metadataURI URI describing the card (image, grade, set...).
    /// @return cardId The new card id, also the future token id.
    function submitCard(bytes32 certId, string calldata metadataURI) external returns (uint256 cardId) {
        if (certId == bytes32(0)) revert EmptyCertId();
        if (usedCert[certId]) revert CertAlreadyUsed(certId);
        usedCert[certId] = true;
        cardId = ++cardCount;
        cards[cardId] = Card(certId, msg.sender, State.Submitted, metadataURI);
        emit CardSubmitted(cardId, msg.sender, certId, metadataURI);
    }

    /// @notice Operator confirms the physical card is in the vault and mints the token to the depositor.
    /// @param cardId Id of a card in `Submitted` state.
    function verifyAndVault(uint256 cardId) external onlyRole(VAULT_OPERATOR_ROLE) {
        Card storage card = _requireState(cardId, State.Submitted);
        card.state = State.Vaulted;
        emit CardVaulted(cardId, card.depositor, msg.sender);
        _mint(card.depositor, cardId);
    }

    /// @notice Operator rejects a submission (fake, damaged, never arrived). Terminal; certId stays used.
    /// @param cardId Id of a card in `Submitted` state.
    function rejectCard(uint256 cardId) external onlyRole(VAULT_OPERATOR_ROLE) {
        Card storage card = _requireState(cardId, State.Submitted);
        card.state = State.Rejected;
        emit CardRejected(cardId, msg.sender);
    }

    /// @notice Burn the token to claim the physical card from the vault.
    /// @param tokenId A `Vaulted` token owned by the caller (listed cards must be delisted first).
    function redeem(uint256 tokenId) external {
        Card storage card = _requireState(tokenId, State.Vaulted);
        if (ownerOf(tokenId) != msg.sender) revert NotTokenOwner(tokenId);
        card.state = State.Redeemed;
        emit CardRedeemed(tokenId, msg.sender);
        _burn(tokenId);
    }

    /// @notice Current custody state of a card.
    /// @param cardId Card id.
    function stateOf(uint256 cardId) external view returns (State) {
        return cards[cardId].state;
    }

    /// @notice Metadata URI supplied at submission.
    /// @param tokenId Minted token id.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return cards[tokenId].metadataURI;
    }

    /// @inheritdoc ERC721
    function supportsInterface(bytes4 interfaceId) public view override(ERC721, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    /// @dev Derive Listed/Vaulted when custody moves into/out of the market. Only the market itself may
    ///      pull tokens in, so a token can never sit in the market without a listing or swap offer.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        address m = market;
        if (to == m && m != address(0) && auth != m) revert DirectTransferToMarket(tokenId);
        from = super._update(to, tokenId, auth);
        if (m == address(0) || to == address(0)) return from;
        if (to == m) {
            cards[tokenId].state = State.Listed;
            emit CardListed(tokenId, from);
        } else if (from == m) {
            cards[tokenId].state = State.Vaulted;
            emit CardDelisted(tokenId, to);
        }
    }

    function _requireState(uint256 cardId, State expected) private view returns (Card storage card) {
        card = cards[cardId];
        if (card.state != expected) revert InvalidState(cardId, card.state);
    }
}
