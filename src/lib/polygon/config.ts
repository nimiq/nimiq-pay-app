import { POLYGON_TOKENS } from '@nimiq/gasless-sdk/core'
import { isTestnet } from '@/lib'

const defaultRpcUrl = isTestnet
  ? 'https://polygon-amoy-bor-rpc.publicnode.com'
  : 'https://polygon-bor-rpc.publicnode.com'

export const polygonUsdtConfig = {
  networkId: 137,
  rpcUrl: (!isTestnet && import.meta.env.VITE_POLYGON_RPC_URL) || defaultRpcUrl,
  tokenContract: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F' as const,
  // The legacy contracts belong to the OpenGSN gas abstraction that sent USDT before the gasless relay.
  // We keep them to read transactions and fee pools created back then.
  legacyTransferContract: '0x98E69a6927747339d5E543586FC0262112eBe4BD' as const,
  legacyRelayHubContract: '0x6C28AfC105e65782D9Ea6F2cA68df84C9e7d750d' as const,
  htlcContract: '0xF615bD7EA00C4Cc7F39Faad0895dB5f40891359f' as const,
  earliestHistoryScanHeight: 84_880_826,
  rpcMaxBlockRange: 3_000,
  gasless: {
    relayUrl: 'https://nim-gasless-relayer.up.railway.app',
    transferContract: '0x7d049246587AB0f61C89482514e13cCE31AF89b3' as const,
    relays: ['0xc897f4060C77A0D5854346C64fC60FaC0f98D1bf'],
    deployBlock: 98_752_478,
    maxAcceptableFee: 500_000n,
  },
} as const

export const polygonFundsSignatureContracts: readonly string[] = [
  ...POLYGON_TOKENS.map(token => token.address),
  polygonUsdtConfig.gasless.transferContract,
  polygonUsdtConfig.htlcContract,
  polygonUsdtConfig.legacyTransferContract,
  // Uniswap Permit2, the same address on every chain
  '0x000000000022D473030F116dDEE9F6B43aC78BA3',
]
