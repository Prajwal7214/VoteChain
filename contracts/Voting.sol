// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Voting - multi-campaign on-chain e-voting
/// @notice The admin registers voter wallets and creates voting campaigns with a time window.
///         Each registered voter can vote once per campaign. The admin declares the results.
contract Voting {
    struct Campaign {
        uint256 id;
        string title;
        string description;
        uint64 startTime;
        uint64 endTime;
        bool resultsDeclared;
        uint256 totalVotes;
    }

    struct Candidate {
        uint256 id;
        string name;
        string party;
        uint256 voteCount;
    }

    address public immutable admin;
    uint256 public voterCount;

    Campaign[] private campaigns;
    mapping(uint256 => Candidate[]) private candidates;
    mapping(address => bool) public isVoter;
    mapping(uint256 => mapping(address => bool)) public hasVoted;

    event VoterRegistered(address indexed voter);
    event CampaignCreated(uint256 indexed campaignId, string title, uint64 startTime, uint64 endTime);
    event VoteCast(uint256 indexed campaignId, address indexed voter);
    event ResultsDeclared(uint256 indexed campaignId);

    modifier onlyAdmin() {
        require(msg.sender == admin, "Only admin");
        _;
    }

    modifier exists(uint256 campaignId) {
        require(campaignId < campaigns.length, "Invalid campaign");
        _;
    }

    constructor() {
        admin = msg.sender;
    }

    // ---------- Admin ----------

    function registerVoter(address voter) external onlyAdmin {
        require(voter != address(0), "Invalid address");
        require(!isVoter[voter], "Already registered");
        isVoter[voter] = true;
        voterCount++;
        emit VoterRegistered(voter);
    }

    function createCampaign(
        string calldata title,
        string calldata description,
        uint64 startTime,
        uint64 endTime,
        string[] calldata names,
        string[] calldata parties
    ) external onlyAdmin returns (uint256 id) {
        require(bytes(title).length > 0, "Title required");
        require(endTime > startTime && endTime > block.timestamp, "Invalid time window");
        require(names.length >= 2, "Need at least 2 candidates");
        require(names.length == parties.length, "Names/parties length mismatch");

        id = campaigns.length;
        campaigns.push(Campaign(id, title, description, startTime, endTime, false, 0));
        for (uint256 i = 0; i < names.length; i++) {
            require(bytes(names[i]).length > 0, "Candidate name required");
            candidates[id].push(Candidate(i, names[i], parties[i], 0));
        }
        emit CampaignCreated(id, title, startTime, endTime);
    }

    /// @notice Closes voting (if still open) and publishes the results
    function declareResults(uint256 campaignId) external onlyAdmin exists(campaignId) {
        Campaign storage c = campaigns[campaignId];
        require(!c.resultsDeclared, "Already declared");
        require(block.timestamp >= c.startTime, "Voting not started");
        c.resultsDeclared = true;
        if (block.timestamp < c.endTime) c.endTime = uint64(block.timestamp);
        emit ResultsDeclared(campaignId);
    }

    // ---------- Voter ----------

    function vote(uint256 campaignId, uint256 candidateId) external exists(campaignId) {
        Campaign storage c = campaigns[campaignId];
        require(isVoter[msg.sender], "Not a registered voter");
        require(block.timestamp >= c.startTime, "Voting not started");
        require(block.timestamp < c.endTime && !c.resultsDeclared, "Voting closed");
        require(!hasVoted[campaignId][msg.sender], "Already voted");
        require(candidateId < candidates[campaignId].length, "Invalid candidate");

        hasVoted[campaignId][msg.sender] = true;
        candidates[campaignId][candidateId].voteCount++;
        c.totalVotes++;
        emit VoteCast(campaignId, msg.sender);
    }

    // ---------- Views ----------

    function campaignCount() external view returns (uint256) {
        return campaigns.length;
    }

    function getCampaign(uint256 campaignId) external view exists(campaignId) returns (Campaign memory) {
        return campaigns[campaignId];
    }

    function getCandidates(uint256 campaignId) external view exists(campaignId) returns (Candidate[] memory) {
        return candidates[campaignId];
    }

    /// @return name winner's name, votes winner's vote count, tie true if the top count is shared
    function getWinner(uint256 campaignId)
        external
        view
        exists(campaignId)
        returns (string memory name, uint256 votes, bool tie)
    {
        require(campaigns[campaignId].resultsDeclared, "Results not declared");
        Candidate[] storage list = candidates[campaignId];
        uint256 best;
        for (uint256 i = 0; i < list.length; i++) {
            if (list[i].voteCount > votes) {
                votes = list[i].voteCount;
                best = i;
                tie = false;
            } else if (list[i].voteCount == votes && i > 0) {
                tie = true;
            }
        }
        name = list[best].name;
    }
}
