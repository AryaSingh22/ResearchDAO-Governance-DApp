import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";

describe("Treasury streams", function () {
  const STREAM = ethers.parseEther("1");
  const DURATION = 1000;

  async function deployTreasuryFixture() {
    const [owner, recipient, other] = await ethers.getSigners();
    const Treasury = await ethers.getContractFactory("Treasury");
    const treasury = await Treasury.deploy(owner.address);
    // Fund well above the stream so an overpayment would succeed if the bug were present.
    await owner.sendTransaction({ to: await treasury.getAddress(), value: ethers.parseEther("10") });
    return { treasury, owner, recipient, other };
  }

  it("never pays out more than the stream total after the duration has passed", async function () {
    const { treasury, recipient } = await loadFixture(deployTreasuryFixture);
    await treasury.createStream(recipient.address, STREAM, DURATION);

    // Wait three times the stream's duration.
    await time.increase(DURATION * 3);

    expect(await treasury.getClaimableAmount(recipient.address)).to.equal(STREAM);
    await expect(treasury.connect(recipient).claimStream()).to.changeEtherBalances(
      [treasury, recipient],
      [-STREAM, STREAM]
    );

    const info = await treasury.getStreamInfo(recipient.address);
    expect(info.claimedAmount).to.equal(STREAM);
    expect(info.active).to.equal(false);
    await expect(treasury.connect(recipient).claimStream()).to.be.revertedWith("no active stream");
  });

  it("caps the final claim when part of the stream was already claimed", async function () {
    const { treasury, recipient } = await loadFixture(deployTreasuryFixture);
    await treasury.createStream(recipient.address, STREAM, DURATION);

    await time.increase(DURATION / 2);
    await treasury.connect(recipient).claimStream();
    const claimedSoFar = (await treasury.getStreamInfo(recipient.address)).claimedAmount;

    await time.increase(DURATION * 5);
    await expect(treasury.connect(recipient).claimStream()).to.changeEtherBalance(
      recipient,
      STREAM - claimedSoFar
    );
    expect((await treasury.getStreamInfo(recipient.address)).claimedAmount).to.equal(STREAM);
  });

  it("refuses to overwrite a stream that is still active", async function () {
    const { treasury, recipient } = await loadFixture(deployTreasuryFixture);
    await treasury.createStream(recipient.address, STREAM, DURATION);
    await expect(treasury.createStream(recipient.address, STREAM, DURATION)).to.be.revertedWith(
      "stream already active"
    );
  });

  it("allows a new stream once the previous one is fully claimed", async function () {
    const { treasury, recipient } = await loadFixture(deployTreasuryFixture);
    await treasury.createStream(recipient.address, STREAM, DURATION);
    await time.increase(DURATION);
    await treasury.connect(recipient).claimStream();
    await expect(treasury.createStream(recipient.address, STREAM, DURATION)).to.not.be.reverted;
  });
});
