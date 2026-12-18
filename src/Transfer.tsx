import { useRef, useState } from 'react'
import { Download, FileInput, FileSpreadsheet, Undo2 } from 'lucide-react'
import { csvExport, decodeBackup, encodeBackup, restorePlan } from './data'
import { Modal } from './components'
import type { Flight } from './core'
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
type Preview = { flights: Flight[]; exportedAt: number | null }
export default function Transfer({
  flights,
  recovery,
  save,
  close,
}: {
  flights: Flight[]
  recovery: Flight[] | null
  save: (flights: Flight[], recovery: Flight[]) => Promise<void>
  close: () => void
}) {
  const input = useRef<HTMLInputElement>(null),
    [prepared, setPrepared] = useState<File | null>(null),
    [busy, sb] = useState(false),
    [preview, sp] = useState<Preview | null>(null),
    [mode, sm] = useState<'merge' | 'replace'>('merge'),
    [confirm, sc] = useState(false),
    [error, se] = useState(''),
    [notice, sn] = useState('')
  const plan = preview ? restorePlan(flights, preview.flights, mode) : null
  async function run(work: () => Promise<void>) {
    sb(true)
    se('')
    sn('')
    try {
      await work()
    } catch (e) {
      se(
        e instanceof Error
          ? e.message
          : 'This operation could not finish. Your log was not changed.',
      )
    } finally {
      sb(false)
    }
  }
  function open(p: Preview, mode: 'merge' | 'replace' = 'merge') {
    sp(p)
    sm(mode)
    se('')
    sn('')
  }
  async function apply() {
    if (!plan) return
    void run(async () => {
      await save(plan.flights, flights)
      sn('Restore complete. Your log contains ' + plan.flights.length + ' flights.')
      sp(null)
      sc(false)
    })
  }
  function exp(csv: boolean) {
    void run(async () => {
      const name =
          'Flightbook-' + new Date().toISOString().replace(/[:.]/g, '-') + (csv ? '.csv' : '.json'),
        type = csv ? 'text/csv;charset=utf-8' : 'application/json',
        text = csv ? csvExport(flights) : await encodeBackup(flights),
        file = new File([text], name, { type })
      setPrepared(file)
      if (!navigator.canShare?.({ files: [file] })) download(name, text, type)
      sn('Export prepared. Keep the file in a safe location.')
    })
  }
  async function share(file: File) {
    try {
      await navigator.share({ files: [file], title: 'Flightbook backup' })
      sn('File shared. Keep a copy somewhere safe.')
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError'))
        se('Sharing was unavailable. Use Download file instead.')
    }
  }
  return (
    <Modal
      title="Backup & export"
      close={() => {
        if (!busy) close()
      }}
      closeLabel="Back"
    >
      <div className="stack">
        <p>
          Your log is stored on this device. Keep a backup somewhere safe before replacing or
          removing the app.
        </p>
        <section>
          <h3>Export all {flights.length} flights</h3>
          <div className="card form-rows">
            <button disabled={busy} onClick={() => exp(false)}>
              <Download />
              Export lossless backup
            </button>
            <button disabled={busy} onClick={() => exp(true)}>
              <FileSpreadsheet />
              Export CSV
            </button>
          </div>
          <p className="foot">
            JSON preserves IDs, local dates, airports, original inputs, corrections and metric
            provenance. CSV is for spreadsheets only. Possible formulas are escaped.
          </p>
        </section>
        <section>
          <h3>Restore</h3>
          <div className="card form-rows">
            <button disabled={busy} onClick={() => input.current?.click()}>
              <FileInput />
              Import backup
            </button>
            {recovery !== null && (
              <button
                disabled={busy}
                onClick={() => open({ flights: recovery, exportedAt: null }, 'replace')}
              >
                <Undo2 />
                Recover log from before last restore
              </button>
            )}
          </div>
          <input
            hidden
            type="file"
            accept=".json,application/json"
            ref={input}
            aria-label="Choose backup file"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file)
                void run(async () => {
                  if (file.size > 32 * 1024 * 1024)
                    throw Error('The backup is larger than 32 MiB. Your log has not changed.')
                  open(await decodeBackup(await file.text()))
                })
            }}
          />
          <p className="foot">
            Review a backup before merging or replacing. Before every restore, the current log is
            saved as the recovery copy. The next restore replaces that copy. Display settings stay
            unchanged.
          </p>
        </section>
        {busy && <p role="status">Preparing your data…</p>}
        {!preview && error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        {prepared && (
          <div className="card form-rows">
            {navigator.canShare?.({ files: [prepared] }) && (
              <button className="text" onClick={() => void share(prepared)}>
                Share / Save to Files
              </button>
            )}
            <button
              className="text"
              onClick={() =>
                void prepared.text().then((text) => download(prepared.name, text, prepared.type))
              }
            >
              Download file
            </button>
          </div>
        )}
      </div>
      {preview && plan && (
        <Modal
          title="Review restore"
          close={() => {
            if (!busy) sp(null)
          }}
        >
          <div className="stack">
            <section className="card form-rows">
              <p>
                Flights<strong>{preview.flights.length}</strong>
              </p>
              <p>
                Created
                <strong>
                  {preview.exportedAt == null
                    ? 'Local recovery copy'
                    : new Date((preview.exportedAt + 978307200) * 1000).toLocaleString()}
                </strong>
              </p>
              <p>
                Format version<strong>1</strong>
              </p>
            </section>
            <section className="card">
              <h3>Restore mode</h3>
              <div className="segment">
                {(['merge', 'replace'] as const).map((m) => (
                  <button key={m} aria-pressed={m === mode} onClick={() => sm(m)}>
                    {m === 'merge' ? 'Merge' : 'Replace'}
                  </button>
                ))}
              </div>
              {mode === 'merge' ? (
                <>
                  <p>
                    Add {plan.added} new flights. Keep {plan.unchanged} identical entries and{' '}
                    {plan.conflicts} local entries that differ from the backup.
                  </p>
                  {plan.possibleDuplicates > 0 && (
                    <p className="warning">
                      {plan.possibleDuplicates} incoming flights share a route and date with your
                      log. Their different IDs are preserved.
                    </p>
                  )}
                </>
              ) : (
                <p>
                  Replace all {flights.length} flights on this device with the{' '}
                  {preview.flights.length} flights in this backup.
                </p>
              )}
              <strong>Result: {plan.flights.length} flights</strong>
            </section>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button
              className={mode === 'merge' ? 'primary' : 'danger-button'}
              disabled={busy}
              onClick={() => (mode === 'merge' ? void apply() : sc(true))}
            >
              Restore
            </button>
          </div>
          {confirm && (
            <Modal
              title="Replace the current log?"
              close={() => {
                if (!busy) sc(false)
              }}
            >
              <p>The current log will be available under Recover log from before last restore.</p>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <button className="danger-button" disabled={busy} onClick={() => void apply()}>
                Replace log
              </button>
            </Modal>
          )}
        </Modal>
      )}
    </Modal>
  )
}
