import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import hre from "hardhat";

describe("MembershipNFT", function () {
    const PRICE = hre.ethers.parseEther("0.01");

    async function deployFixture() {
        const [owner, alice, bob, carol] = await hre.ethers.getSigners();
        const MembershipNFT = await hre.ethers.getContractFactory("MembershipNFT");
        const nft = await MembershipNFT.deploy("Research DAO", "RDAO", "ipfs://", PRICE, 3);
        return { nft, owner, alice, bob, carol };
    }

    describe("minting", function () {
        it("mints a membership for the payer and records it", async function () {
            const { nft, alice } = await loadFixture(deployFixture);
            await expect(nft.connect(alice).mint("alice.json", { value: PRICE }))
                .to.emit(nft, "MemberJoined")
                .withArgs(alice.address, 1n);

            expect(await nft.ownerOf(1)).to.equal(alice.address);
            expect(await nft.isMember(alice.address)).to.be.true;
            expect(await nft.getMembershipTokenId(alice.address)).to.equal(1n);
            expect(await nft.getMemberSince(alice.address)).to.be.gt(0n);
            expect(await nft.tokenURI(1)).to.equal("ipfs://alice.json");
            expect(await nft.totalSupply()).to.equal(1n);
        });

        it("rejects underpayment, a second membership and minting while disabled", async function () {
            const { nft, alice, bob } = await loadFixture(deployFixture);
            await expect(nft.connect(alice).mint("a", { value: PRICE - 1n }))
                .to.be.revertedWith("Insufficient payment");

            await nft.connect(alice).mint("a", { value: PRICE });
            await expect(nft.connect(alice).mint("a", { value: PRICE }))
                .to.be.revertedWith("Already a member");

            await expect(nft.setMintingEnabled(false)).to.emit(nft, "MintingToggled").withArgs(false);
            await expect(nft.connect(bob).mint("b", { value: PRICE }))
                .to.be.revertedWith("Minting disabled");
        });

        it("stops at the max supply", async function () {
            const { nft, owner, alice, bob, carol } = await loadFixture(deployFixture);
            await nft.mintTo(alice.address, "a");
            await nft.mintTo(bob.address, "b");
            await nft.mintTo(carol.address, "c");
            await expect(nft.mintTo(owner.address, "o")).to.be.revertedWith("Max supply reached");
            await expect(nft.connect(owner).mint("o", { value: PRICE }))
                .to.be.revertedWith("Max supply reached");
        });

        it("only lets the owner mint for someone else", async function () {
            const { nft, alice, bob } = await loadFixture(deployFixture);
            await expect(nft.connect(alice).mintTo(bob.address, "b"))
                .to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
            await nft.mintTo(bob.address, "b");
            await expect(nft.mintTo(bob.address, "b")).to.be.revertedWith("Already a member");
        });
    });

    describe("transfers", function () {
        it("cannot be transferred", async function () {
            const { nft, alice, bob } = await loadFixture(deployFixture);
            await nft.mintTo(alice.address, "a");
            await expect(
                nft.connect(alice).transferFrom(alice.address, bob.address, 1)
            ).to.be.revertedWith("MembershipNFT: non-transferable");
        });
    });

    describe("leaving and revoking", function () {
        it("lets the holder or an approved address burn, but nobody else", async function () {
            const { nft, alice, bob, carol } = await loadFixture(deployFixture);
            await nft.mintTo(alice.address, "a");
            await expect(nft.connect(bob).burn(1)).to.be.revertedWith("Not owner or approved");

            await nft.connect(alice).approve(carol.address, 1);
            await expect(nft.connect(carol).burn(1))
                .to.emit(nft, "MemberLeft")
                .withArgs(alice.address, 1n);
            expect(await nft.isMember(alice.address)).to.be.false;
        });

        it("clears the member's records and lowers the member count", async function () {
            const { nft, alice, bob } = await loadFixture(deployFixture);
            await nft.mintTo(alice.address, "a");
            await nft.mintTo(bob.address, "b");
            expect(await nft.totalSupply()).to.equal(2n);

            await nft.connect(alice).burn(1);
            expect(await nft.totalSupply()).to.equal(1n);
            expect(await nft.totalMinted()).to.equal(2n);
            expect(await nft.getMembershipTokenId(alice.address)).to.equal(0n);
            expect(await nft.memberSince(1)).to.equal(0n);
            await expect(nft.getMemberSince(alice.address)).to.be.revertedWith("Not a member");

            await expect(nft.revokeMembership(bob.address))
                .to.emit(nft, "MemberLeft")
                .withArgs(bob.address, 2n);
            expect(await nft.totalSupply()).to.equal(0n);
            expect(await nft.balanceOf(bob.address)).to.equal(0n);
        });

        it("lets a former member join again with a new token", async function () {
            const { nft, alice } = await loadFixture(deployFixture);
            await nft.mintTo(alice.address, "a");
            await nft.revokeMembership(alice.address);
            await nft.connect(alice).mint("a2", { value: PRICE });
            expect(await nft.getMembershipTokenId(alice.address)).to.equal(2n);
            expect(await nft.totalSupply()).to.equal(1n);
        });

        it("only the owner can revoke, and only an existing membership", async function () {
            const { nft, alice, bob } = await loadFixture(deployFixture);
            await nft.mintTo(alice.address, "a");
            await expect(nft.connect(bob).revokeMembership(alice.address))
                .to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
            await expect(nft.revokeMembership(bob.address)).to.be.revertedWith("No membership found");
        });
    });

    describe("admin", function () {
        it("updates price, base URI and max supply, but not below what was minted", async function () {
            const { nft, alice, bob } = await loadFixture(deployFixture);
            await expect(nft.setMintPrice(0)).to.emit(nft, "MintPriceSet").withArgs(0n);
            await nft.connect(alice).mint("a");
            await nft.connect(bob).mint("b");

            await expect(nft.setMaxSupply(1)).to.be.revertedWith("Cannot reduce below current supply");
            await expect(nft.setMaxSupply(10)).to.emit(nft, "MaxSupplySet").withArgs(10n);

            await nft.setBaseURI("https://example.org/");
            expect(await nft.tokenURI(1)).to.equal("https://example.org/a");

            await expect(nft.connect(alice).setMintPrice(1))
                .to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
        });

        it("sends mint fees to the owner on withdraw", async function () {
            const { nft, owner, alice } = await loadFixture(deployFixture);
            await nft.connect(alice).mint("a", { value: PRICE });
            await expect(nft.withdraw()).to.changeEtherBalances([nft, owner], [-PRICE, PRICE]);
            await expect(nft.connect(alice).withdraw())
                .to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
        });
    });
});
