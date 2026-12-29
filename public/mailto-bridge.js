;(function () {
  // 外置脚本而非内联：满足全站 CSP script-src 'self'，不依赖 nonce。
  var params = new URLSearchParams(window.location.search)
  var options = {}
  var keys = ['to', 'cc', 'bcc', 'subject', 'text']
  for (var i = 0; i < keys.length; i++) {
    var value = params.get(keys[i])
    if (value && value.trim()) options[keys[i]] = value
  }

  var message = {
    type: 'compose',
    id: Math.random().toString(36).slice(2) + Date.now().toString(36),
    options: options,
  }

  var delivered = false
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      var channel = new BroadcastChannel('asms2-mailto')
      channel.postMessage(message)
      // 延迟关闭通道，避免个别实现里消息任务尚未派发就被撤销
      window.addEventListener('pagehide', function () {
        channel.close()
      })
      setTimeout(function () {
        channel.close()
      }, 3000)
      delivered = true
    }
  } catch (err) {
    delivered = false
  }

  if (!delivered) {
    try {
      window.localStorage.setItem('asms2:mailto-event', JSON.stringify(message))
      delivered = true
    } catch (err) {
      delivered = false
    }
  }

  // 立即尝试关页；若浏览器拦截脚本关页，页面保留手动入口。
  window.close()
  setTimeout(function () {
    var status = document.getElementById('status')
    if (status && delivered) {
      status.textContent = '写信窗口已在邮箱标签页中打开。此页未自动关闭的话，可直接关闭。'
    } else if (status && !delivered) {
      status.textContent = '当前没有可接收的邮箱标签页，请点击「前往邮箱」后重试。'
    }
  }, 500)
})()
