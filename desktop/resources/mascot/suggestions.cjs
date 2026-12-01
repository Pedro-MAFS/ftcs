const { ipcRenderer } = require('electron')

window.addEventListener('DOMContentLoaded', () => {
  const send = (action, ...args) => ipcRenderer.send('mascot:panel', action, ...args)
  const main = document.querySelector('main')
  const status = document.querySelector('#status')
  const list = document.querySelector('ul')
  let rendered = false
  const measure = () => { if (rendered) send('size', main.offsetHeight + 2) }

  ipcRenderer.on('mascot:suggestions', (_event, { key, items, message }) => {
    status.textContent = message
    status.hidden = !message
    list.replaceChildren(...items.map(item => {
      const row = document.createElement('li')
      const title = document.createElement('strong')
      title.textContent = item.title
      const open = document.createElement('button')
      open.type = 'button'
      open.textContent = '去完成'
      open.setAttribute('aria-label', '去完成：' + item.title)
      open.onclick = () => send('open', key, item.id)
      const basis = document.createElement('p')
      basis.className = 'basis'
      basis.textContent = item.basis
      row.append(title, open, basis)
      return row
    }))
    rendered = true
    measure()
  })
  new ResizeObserver(measure).observe(main)
  document.documentElement.onpointerenter = () => send('enter')
  document.documentElement.onpointerleave = () => send('leave')
  document.onkeydown = event => { if (event.key === 'Escape') send('hide') }
  send('ready')
})
