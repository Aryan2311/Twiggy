// Voice controls only edit the draft and read replies. They cannot submit chat.
export function setupVoice(browser, get) {
  const Recognition =
    browser.SpeechRecognition || browser.webkitSpeechRecognition
  const synth = browser.speechSynthesis
  const mic = get('mic'),
    speaker = get('speaker'),
    input = get('prompt'),
    status = get('voiceStatus')
  let active,
    speaking,
    enabled = false,
    latest = ''
  mic.hidden = !Recognition
  speaker.hidden = !synth || !browser.SpeechSynthesisUtterance

  function silence() {
    if (speaking) {
      speaking = null
      synth.cancel()
    }
  }
  function finish(note) {
    active = null
    mic.setAttribute('aria-pressed', 'false')
    mic.title = 'Voice input'
    status.textContent = note
  }
  function stop() {
    silence()
    latest = ''
    const previous = active
    finish('')
    previous?.abort()
  }
  function read() {
    if (!enabled || !latest || active) return
    silence()
    const utterance = new browser.SpeechSynthesisUtterance(
      latest
        .replace(/^(\d+)\.\s+(\d+) × /gm, 'Option $1. $2 servings of ')
        .replace(/\b1 servings of /g, 'One serving of ')
        .replaceAll(' · ', ', ')
        .replace(/₹(\d+(?:,\d+)*)/g, '$1 rupees')
        .replaceAll('×', 'times')
        .replace(/\bmin\b/g, 'minutes'),
    )
    utterance.lang = 'en-IN'
    speaking = utterance
    utterance.onend = () => {
      if (speaking === utterance) speaking = null
    }
    utterance.onerror = () => {
      if (speaking !== utterance) return
      speaking = null
      status.textContent = 'Audio unavailable. You can still read the reply.'
    }
    try {
      synth.speak(utterance)
    } catch {
      utterance.onerror()
    }
  }
  speaker.onclick = () => {
    enabled = !enabled
    speaker.setAttribute('aria-pressed', String(enabled))
    speaker.title = enabled ? 'Mute spoken replies' : 'Read replies aloud'
    if (!active)
      status.textContent = enabled
        ? 'Spoken replies on. Tap the speaker to mute.'
        : ''
    if (enabled) read()
    else silence()
  }
  mic.onclick = () => {
    if (active) return stop()
    stop()
    const draft = input.value
    try {
      const session = new Recognition()
      active = session
      session.lang = 'en-IN'
      session.continuous = false
      session.interimResults = false
      mic.setAttribute('aria-pressed', 'true')
      mic.title = 'Cancel dictation'
      status.textContent = 'Listening… Tap the microphone to cancel.'
      session.onresult = (e) => {
        if (active !== session) return
        const text = e.results[0][0].transcript.trim()
        const combined = [draft.trim(), text].filter(Boolean).join(' ')
        if (!text || combined.length > input.maxLength)
          return finish('Please try a shorter message.')
        input.value = combined
        finish('Check the transcript, then tap Send.')
        input.focus()
      }
      session.onerror = (e) => {
        if (active === session)
          finish(
            e.error === 'not-allowed'
              ? 'Microphone access blocked. Allow access or type instead.'
              : 'Dictation unavailable. Try again or type instead.',
          )
      }
      session.onend = () => {
        if (active === session)
          finish('No speech detected. Try again or type instead.')
      }
      session.start()
    } catch {
      finish('Could not start the microphone. Try typing instead.')
    }
  }
  input.addEventListener('input', () => {
    if (active) stop()
  })
  return {
    stop,
    reply(answer, preview) {
      // Keep delivery addresses out of spoken checkout previews.
      latest = preview
        ? preview.items.map((i) => i.quantity + ' × ' + i.name).join(', ') +
          ' from ' +
          preview.restaurant +
          '. Total ₹' +
          preview.total +
          '. ' +
          preview.eta_minutes +
          ' minutes. ' +
          (preview.requires_second_confirmation
            ? 'Two confirmations required. '
            : '') +
          'Check the address and confirm on screen.'
        : answer
      read()
    },
  }
}
