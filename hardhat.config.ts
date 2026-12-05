import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";

const config: HardhatUserConfig = {
  solidity: { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
  gasReporter: { enabled: process.env.REPORT_GAS === "true", outputFile: "docs/gas-report.txt", noColors: true },
};

export default config;

