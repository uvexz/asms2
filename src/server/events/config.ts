/** 默认开启；Serverless 平台请在环境变量里设为 0，客户端会自动回退轮询。 */
export function isSseEnabled(): boolean {
  return process.env.SSE_ENABLED !== '0'
}
