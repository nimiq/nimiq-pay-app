import type { RegisteredPoolAddressOptions } from './types'
import { Contract, getAddress } from 'ethers'
import { POLYGON_LEGACY_TRANSFER_ABI } from './abis'

const registeredPoolAddresses = new Map<string, string>()

function createPoolCacheKey(registryAddress: string, tokenAddress: string) {
  return `${getAddress(registryAddress)}:${getAddress(tokenAddress)}`
}

export async function getRegisteredPoolAddress({
  provider,
  registryAddress,
  tokenAddress,
}: RegisteredPoolAddressOptions) {
  const key = createPoolCacheKey(registryAddress, tokenAddress)
  const cached = registeredPoolAddresses.get(key)
  if (cached)
    return cached

  const registry = new Contract(registryAddress, POLYGON_LEGACY_TRANSFER_ABI, provider)
  const poolAddress = getAddress(await registry.registeredTokenPool(tokenAddress))
  registeredPoolAddresses.set(key, poolAddress)
  return poolAddress
}
