const form = document.getElementById('register')
form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = form.querySelector('button')
  const show = (key, text) => { const place = form.querySelector(`[data-error="${key}"]`) ?? form.querySelector('[data-error="detail"]'); place.textContent = text }
  form.querySelectorAll('[data-error]').forEach((place) => { place.textContent = '' })
  button.disabled = true
  try {
    const reply = await fetch('/api/auth/register/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: form.username.value, password: form.password.value, private: form.private.checked }),
    })
    const data = await reply.json()
    if (reply.status === 201) {
      document.getElementById('code').textContent = data.recovery
      document.getElementById('name').textContent = data.username
      form.hidden = true
      document.getElementById('done').hidden = false
      window.scrollTo(0, 0)
    } else if (reply.status === 429) show('detail', 'Gerade kommen zu viele Anfragen von deinem Anschluss. Bitte versuch es später noch einmal.')
    else if (reply.status === 400) for (const [key, value] of Object.entries(data)) show(key, [value].flat().join(' '))
    else show('detail', data.detail ?? 'Das hat nicht geklappt. Bitte versuch es später noch einmal.')
  } catch { show('detail', 'Der Server ist nicht erreichbar. Prüfe deine Verbindung.') }
  button.disabled = false
})
