import test from 'node:test'
import assert from 'node:assert/strict'
import { setupVoice } from '../../public/voice.js'

function fixture(supported = true) {
  const elements = {}
  const get = (id) =>
    (elements[id] ??= {
      value: '',
      maxLength: 500,
      focus() {},
      setAttribute(k, v) {
        this[k] = v
      },
      addEventListener(k, fn) {
        this[k] = fn
      },
    })
  const sessions = [],
    spoken = []
  const browser = {
    webkitSpeechRecognition: class {
      start() {
        sessions.push(this)
      }
      abort() {
        this.onend()
      }
      hear(transcript) {
        this.onresult({ results: [[{ transcript }]] })
      }
    },
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text
      }
    },
    speechSynthesis: {
      speak(u) {
        spoken.push(u)
      },
      cancel() {
        spoken.length = 0
      },
    },
  }
  const voice = setupVoice(supported ? browser : {}, get)
  return { ...elements, voice, sessions, spoken }
}
test('voice confirmation only writes a draft and never submits', () => {
  const { mic, prompt, sessions, voiceStatus } = fixture()
  mic.onclick()
  sessions[0].hear('haan')
  sessions[0].onend()
  assert.equal(prompt.value, 'haan')
  assert.match(voiceStatus.textContent, /Send/)
})
test('late recognition cannot overwrite typed or cancelled drafts', () => {
  const { mic, prompt, sessions } = fixture()
  mic.onclick()
  prompt.value = 'no peanuts'
  prompt.input()
  sessions[0].hear('yes')
  mic.onclick()
  mic.onclick()
  sessions[1].hear('yes')
  assert.equal(prompt.value, 'no peanuts')
})
test('blocked permission and oversized transcripts preserve draft', () => {
  const { mic, prompt, sessions, voiceStatus } = fixture()
  prompt.value = 'veg'
  mic.onclick()
  sessions[0].onerror({ error: 'not-allowed' })
  sessions[0].onend()
  assert.match(voiceStatus.textContent, /blocked/)
  mic.onclick()
  sessions[1].hear('x'.repeat(501))
  assert.equal(prompt.value, 'veg')
})
test('speech is opt-in, excludes preview addresses and stops before dictation', () => {
  const { voice, speaker, spoken, mic } = fixture()
  voice.reply('Deliver to secret street', {
    items: [{ quantity: 2, name: 'Dosa' }],
    restaurant: 'Cafe',
    total: 2400,
    eta_minutes: 24,
    requires_second_confirmation: true,
  })
  assert.equal(spoken.length, 0)
  speaker.onclick()
  assert.match(spoken[0].text, /2400 rupees.*Two confirmations/)
  assert.doesNotMatch(spoken[0].text, /secret/)
  mic.onclick()
  assert.equal(spoken.length, 0)
})
test('speech can be muted and cleared between conversations', () => {
  const { speaker, voice, spoken } = fixture()
  speaker.onclick()
  voice.reply('1. 1 × Dosa · ₹240 · 20 min')
  assert.equal(
    spoken[0].text,
    'Option 1. One serving of Dosa, 240 rupees, 20 minutes',
  )
  assert.equal(spoken.length, 1)
  speaker.onclick()
  voice.stop()
  speaker.onclick()
  assert.equal(spoken.length, 0)
})
test('unsupported browsers retain text input', () => {
  const { mic, speaker, voice } = fixture(false)
  assert(mic.hidden && speaker.hidden)
  voice.stop()
  voice.reply('text only')
})
