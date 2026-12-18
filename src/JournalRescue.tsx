import { useState } from 'react'
import { encodeBackup, readRescueCopies } from './data'
import { downloadFile } from './export-file'

type RescueFile = { file: File; label: string; count: number }
export default function JournalRescue() {
  const [busy, setBusy] = useState(false),
    [files, setFiles] = useState<RescueFile[] | null>(null),
    [message, setMessage] = useState('')
  async function prepare() {
    setBusy(true)
    setMessage('')
    try {
      const candidates = await readRescueCopies(),
        ready: RescueFile[] = []
      let skipped = 0
      for (const { source, flights } of candidates) {
        try {
          const contents = await encodeBackup(flights)
          ready.push({
            file: new File([contents], 'Flightbook-rescued-' + source + '.json', {
              type: 'application/json',
            }),
            label: source === 'current' ? 'Current log' : 'Pre-restore recovery copy',
            count: flights.length,
          })
        } catch {
          skipped++
        }
      }
      setFiles(ready)
      if (skipped)
        setMessage('Some saved data could not be prepared as a valid backup. Nothing was changed.')
    } catch {
      setFiles([])
      setMessage('The browser could not open the saved journal for read-only recovery.')
    } finally {
      setBusy(false)
    }
  }
  async function share(file: File) {
    try {
      await navigator.share({ files: [file], title: 'Flightbook recovered backup' })
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError'))
        setMessage('Sharing was unavailable. Use Download backup instead.')
    }
  }
  return (
    <section className="stack">
      <h3>Read-only recovery</h3>
      <p>
        Check the current log and the previous restore copy separately. This does not overwrite,
        repair, or clear either copy.
      </p>
      <button className="text" disabled={busy} onClick={() => void prepare()}>
        {busy ? 'Checking copies…' : 'Check for recoverable copies'}
      </button>
      {message && <p role="status">{message}</p>}
      {files?.length === 0 && (
        <p>
          No complete backup could be prepared from this browser. Use a previously exported JSON
          backup; do not clear this site’s data.
        </p>
      )}
      {!!files?.length && (
        <p>
          Save a copy below before doing anything else. To check it, import it in a separate browser
          profile and review the flight count. Do not clear this site’s data.
        </p>
      )}
      {files?.map(({ file, label, count }) => (
        <div key={file.name} className="card form-rows">
          <strong>
            {label}: {count} {count === 1 ? 'flight' : 'flights'}
          </strong>
          <button className="text" onClick={() => downloadFile(file)}>
            Download {label.toLowerCase()} backup
          </button>
          {navigator.canShare?.({ files: [file] }) && (
            <button className="text" onClick={() => void share(file)}>
              Share / Save {label.toLowerCase()} to Files
            </button>
          )}
        </div>
      ))}
    </section>
  )
}
