// WebView2 and browser previews expose the host OS in their user agent.
export const isWindows = /Windows NT/i.test(navigator.userAgent)
export const shortcutKey = isWindows ? 'Ctrl' : '⌘'
export const credentialStore = isWindows ? '凭据管理器' : '钥匙串'
