// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

/**
 * @title MockBDTc
 * @notice Digital Bangladeshi Taka (BDTc) ERC-20 + EIP-2612 Permit token for KendraFi escrow settlement.
 * International AI Builders Congress 2026 — FinSphere AI / SME Capital Engine.
 */
contract MockBDTc {
    string public constant name = "Bangladeshi Taka Digital Coin";
    string public constant symbol = "BDTc";
    uint8 public constant decimals = 18;

    uint256 public totalSupply;
    address public owner;

    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 public constant PERMIT_TYPEHASH = keccak256(
        "Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"
    );
    uint256 private constant _SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D57617F1A13DDFF7FF75F57A08BFF86;

    mapping(address => bool) public isMinter;
    mapping(address => uint256) public nonces;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event MinterUpdated(address indexed minter, bool allowed);

    modifier onlyOwner() {
        require(msg.sender == owner, "MockBDTc: NOT_OWNER");
        _;
    }

    modifier onlyMinter() {
        require(isMinter[msg.sender] || msg.sender == owner, "MockBDTc: NOT_MINTER");
        _;
    }

    constructor() {
        owner = msg.sender;
        isMinter[msg.sender] = true;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
        // Mint initial test reserve to deployer (1,000,000 BDTc)
        _mint(msg.sender, 1_000_000 * 10 ** 18);
    }

    function setMinter(address minter, bool allowed) external onlyOwner {
        require(minter != address(0), "MockBDTc: ZERO_ADDRESS");
        isMinter[minter] = allowed;
        emit MinterUpdated(minter, allowed);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(to != address(0), "MockBDTc: ZERO_ADDRESS");
        require(balanceOf[msg.sender] >= amount, "MockBDTc: INSUFFICIENT_BALANCE");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /**
     * @notice EIP-2612 gasless approval via off-chain secp256k1 signature.
     */
    function permit(
        address tokenOwner,
        address spender,
        uint256 value,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        require(block.timestamp <= deadline, "MockBDTc: PERMIT_EXPIRED");
        require(uint256(s) <= _SECP256K1_HALF_N, "MockBDTc: INVALID_S");
        require(v == 27 || v == 28, "MockBDTc: INVALID_V");

        bytes32 structHash = keccak256(
            abi.encode(
                PERMIT_TYPEHASH,
                tokenOwner,
                spender,
                value,
                nonces[tokenOwner]++,
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
        address recovered = ecrecover(digest, v, r, s);
        require(recovered != address(0) && recovered == tokenOwner, "MockBDTc: INVALID_SIGNER");

        allowance[tokenOwner][spender] = value;
        emit Approval(tokenOwner, spender, value);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(to != address(0), "MockBDTc: ZERO_ADDRESS");
        require(balanceOf[from] >= amount, "MockBDTc: INSUFFICIENT_BALANCE");
        if (allowance[from][msg.sender] != type(uint256).max) {
            require(allowance[from][msg.sender] >= amount, "MockBDTc: INSUFFICIENT_ALLOWANCE");
            allowance[from][msg.sender] -= amount;
        }
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }

    function mint(address to, uint256 amount) external onlyMinter {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external {
        require(balanceOf[from] >= amount, "MockBDTc: INSUFFICIENT_BALANCE");
        if (msg.sender != from && allowance[from][msg.sender] != type(uint256).max) {
            require(allowance[from][msg.sender] >= amount, "MockBDTc: INSUFFICIENT_ALLOWANCE");
            allowance[from][msg.sender] -= amount;
        }
        balanceOf[from] -= amount;
        totalSupply -= amount;
        emit Transfer(from, address(0), amount);
    }

    function _mint(address to, uint256 amount) internal {
        require(to != address(0), "MockBDTc: ZERO_ADDRESS");
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }
}
