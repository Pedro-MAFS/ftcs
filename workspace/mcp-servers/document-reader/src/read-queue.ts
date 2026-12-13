// A slot covers the original bytes, OfficeCLI and worker processing together.
let available = 2
const waiting = new Set<() => void>()

export async function withReadSlot<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  if (available > 0) {
    available--
  } else {
    await new Promise<void>((resolve, reject) => {
      const resume = () => {
        waiting.delete(resume)
        signal.removeEventListener('abort', cancel)
        resolve()
      }
      const cancel = () => {
        waiting.delete(resume)
        reject(signal.reason)
      }
      waiting.add(resume)
      signal.addEventListener('abort', cancel, { once: true })
    })
  }

  try {
    // Cancellation can race with the handoff before the awaiting caller resumes.
    signal.throwIfAborted()
    return await read()
  } finally {
    // Hand the slot directly to the oldest waiter so a new call cannot jump ahead.
    const next = waiting.values().next().value
    if (next) next()
    else available++
  }
}
