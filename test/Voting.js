const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

describe("Voting", function () {
  async function deployFixture() {
    const [admin, alice, bob, carol] = await ethers.getSigners();
    const voting = await ethers.deployContract("Voting");
    await voting.registerVoter(alice.address);
    await voting.registerVoter(bob.address);
    return { voting, admin, alice, bob, carol };
  }

  // Campaign 0 is live now for one hour
  async function liveFixture() {
    const f = await deployFixture();
    const now = await time.latest();
    await f.voting.createCampaign("Class Rep", "Pick a rep", now, now + 3600, ["Asha", "Ravi"], ["A", "B"]);
    return { ...f, now };
  }

  it("sets the deployer as admin", async function () {
    const { voting, admin } = await loadFixture(deployFixture);
    expect(await voting.admin()).to.equal(admin.address);
    expect(await voting.voterCount()).to.equal(2);
  });

  it("only admin can register voters and create campaigns", async function () {
    const { voting, alice, carol } = await loadFixture(deployFixture);
    await expect(voting.connect(alice).registerVoter(carol.address)).to.be.revertedWith("Only admin");
    await expect(voting.connect(alice).createCampaign("X", "", 0, 9999999999, ["a", "b"], ["", ""])).to.be.revertedWith("Only admin");
  });

  it("rejects duplicate voters", async function () {
    const { voting, alice } = await loadFixture(deployFixture);
    await expect(voting.registerVoter(alice.address)).to.be.revertedWith("Already registered");
  });

  it("validates new campaigns", async function () {
    const { voting } = await loadFixture(deployFixture);
    const now = await time.latest();
    await expect(voting.createCampaign("", "", now, now + 10, ["a", "b"], ["", ""])).to.be.revertedWith("Title required");
    await expect(voting.createCampaign("T", "", now, now - 1, ["a", "b"], ["", ""])).to.be.revertedWith("Invalid time window");
    await expect(voting.createCampaign("T", "", now, now + 10, ["a"], [""])).to.be.revertedWith("Need at least 2 candidates");
    await expect(voting.createCampaign("T", "", now, now + 10, ["a", "b"], [""])).to.be.revertedWith("Names/parties length mismatch");
    await expect(voting.createCampaign("T", "D", now, now + 10, ["a", "b"], ["", ""]))
      .to.emit(voting, "CampaignCreated").withArgs(0, "T", now, now + 10);
    expect(await voting.campaignCount()).to.equal(1);
  });

  it("lets a registered voter vote once per campaign", async function () {
    const { voting, alice, now } = await loadFixture(liveFixture);
    await expect(voting.connect(alice).vote(0, 1)).to.emit(voting, "VoteCast").withArgs(0, alice.address);
    await expect(voting.connect(alice).vote(0, 0)).to.be.revertedWith("Already voted");
    expect(await voting.hasVoted(0, alice.address)).to.equal(true);
    const [, ravi] = await voting.getCandidates(0);
    expect(ravi.voteCount).to.equal(1);

    // Same voter can vote in a different campaign
    await voting.createCampaign("Sports Captain", "", now, now + 3600, ["X", "Y"], ["", ""]);
    await expect(voting.connect(alice).vote(1, 0)).to.emit(voting, "VoteCast");
  });

  it("rejects unregistered voters and invalid input", async function () {
    const { voting, alice, carol } = await loadFixture(liveFixture);
    await expect(voting.connect(carol).vote(0, 0)).to.be.revertedWith("Not a registered voter");
    await expect(voting.connect(alice).vote(0, 5)).to.be.revertedWith("Invalid candidate");
    await expect(voting.connect(alice).vote(7, 0)).to.be.revertedWith("Invalid campaign");
  });

  it("enforces the time window", async function () {
    const { voting, alice } = await loadFixture(deployFixture);
    const now = await time.latest();
    await voting.createCampaign("Later", "", now + 100, now + 200, ["a", "b"], ["", ""]);
    await expect(voting.connect(alice).vote(0, 0)).to.be.revertedWith("Voting not started");
    await time.increaseTo(now + 250);
    await expect(voting.connect(alice).vote(0, 0)).to.be.revertedWith("Voting closed");
  });

  it("declares results, closes voting and reports the winner", async function () {
    const { voting, alice, bob } = await loadFixture(liveFixture);
    await voting.connect(alice).vote(0, 0);
    await expect(voting.getWinner(0)).to.be.revertedWith("Results not declared");
    await expect(voting.connect(alice).declareResults(0)).to.be.revertedWith("Only admin");
    await expect(voting.declareResults(0)).to.emit(voting, "ResultsDeclared").withArgs(0);
    await expect(voting.declareResults(0)).to.be.revertedWith("Already declared");
    await expect(voting.connect(bob).vote(0, 1)).to.be.revertedWith("Voting closed");
    const [name, votes, tie] = await voting.getWinner(0);
    expect([name, votes, tie]).to.deep.equal(["Asha", 1n, false]);
  });

  it("reports a tie", async function () {
    const { voting, alice, bob } = await loadFixture(liveFixture);
    await voting.connect(alice).vote(0, 0);
    await voting.connect(bob).vote(0, 1);
    await voting.declareResults(0);
    const [, , tie] = await voting.getWinner(0);
    expect(tie).to.equal(true);
  });
});
