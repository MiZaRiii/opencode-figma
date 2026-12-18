(() => {
  const subscribers = new Set()
  const emit = (type, data) => subscribers.forEach(fn => fn(type, data))
  const main = (type, payload) => parent.postMessage({ pluginMessage: { type, payload } }, '*')
  const connecting = message => emit('connection', { connected: false, message })
  let socket, init, reconnect, serial = 0, retryDelay = 800, lastSave = '', pending
  const post = (type, payload) => {
    if (socket?.readyState !== WebSocket.OPEN) {
      if (type !== 'result') emit('error', { message: 'Нет соединения с мостом. Текст сохранён в поле ввода.' })
      return
    }
    socket.send(JSON.stringify({ type, payload }))
  }
  function connect() {
    clearTimeout(reconnect)
    if (!init) return
    connecting('Подключение к мосту…')
    let ws
    try { ws = new WebSocket('ws://localhost:41973/figma') }
    catch (err) {
      connecting('Figma заблокировала подключение')
      emit('error', { message: err.message })
      return
    }
    socket = ws
    ws.onopen = () => {
      if (socket === ws) post('hello', { ...init, key: '__LOCAL_KEY__' })
    }
    ws.onmessage = event => {
      if (socket !== ws) return
      const { type, payload } = JSON.parse(event.data)
      if (type === 'tool') return main(type, payload)
      if (type === 'state' && payload.connected) {
        retryDelay = 800
        const data = { directory: payload.directory, sessionID: payload.sessionID, model: payload.model }
        if (JSON.stringify(data) !== lastSave) {
          init.saved = data
          lastSave = JSON.stringify(data)
          main('save', data)
        }
      }
      if (type === 'accepted' || type === 'error') pending = undefined
      emit(type, payload)
    }
    ws.onclose = () => {
      if (socket !== ws) return
      if (pending) emit('error', { message: 'Связь прервалась при отправке. Проверь последнее сообщение после подключения.' })
      pending = undefined
      emit('connection', { connected: false, message: 'Мост недоступен. Запусти Install.cmd.' })
      reconnect = setTimeout(connect, retryDelay)
      retryDelay = Math.min(8000, retryDelay * 1.6)
    }
  }
  addEventListener('message', e => {
    // Figma Desktop may forward sandbox messages via an intermediate frame.
    if (e.data?.pluginMessage?.channel !== '__CHANNEL__') return
    const { type, payload } = e.data.pluginMessage
    if (type === 'boot') connecting('Чтение выделения…')
    else if (type === 'initError') emit('error', payload)
    else if (type === 'init') {
      init = payload
      emit('selection', init.selection)
      connect()
    } else if (type === 'selection') {
      if (init) init.selection = payload
      emit(type, payload)
    } else if (type === 'result') post(type, payload)
    else if (type === 'snapshot' && pending?.id === payload.id) {
      post('prompt', { text: pending.text, selection: payload.selection })
    }
  })
  window.oc = {
    on(fn) { subscribers.add(fn); return () => subscribers.delete(fn) },
    send(type, payload = {}) {
      if (type === 'ready') { connecting('Ожидание Figma…'); main(type, payload) }
      else if (type === 'resize') main(type, payload)
      else if (type === 'retry') {
        if (socket?.readyState === WebSocket.OPEN) post(type, payload)
        else { socket?.close(); connect() }
      } else if (type === 'prompt') {
        if (pending || !payload.text?.trim()) return
        if (socket?.readyState !== WebSocket.OPEN) return emit('error', { message: 'Дождись подключения к OpenCode.' })
        pending = { text: payload.text, id: ++serial }
        main('snapshot', { id: serial })
      } else post(type, payload)
    }
  }
})()
