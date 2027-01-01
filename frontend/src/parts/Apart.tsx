import { list, type Result } from '../api'

/** One number for all features together: how easily old and new rows can be told apart. */
export default function Apart({ r }: { r: Result }) {
  const a = r.apart, word = a.auc < 0.55 ? 'No. Old and new rows look the same.' : a.auc < 0.7 ? 'A little. Some new rows give themselves away.' : a.auc < 0.9 ? 'Often. The new rows are clearly different.' : 'Almost always. The model works on rows it has hardly ever seen.'
  return (
    <section className="apart" aria-labelledby="a-h"><div><h2 id="a-h">Can a model tell old rows from new ones?</h2><p>{word}{a.by.length > 0 && a.auc >= 0.55 && ` It looks at ${list(a.by.slice(0, 3))}.`}</p></div>
      <div className="dial" role="img" aria-label={`${a.auc.toFixed(2)} on a scale from 0.5 to 1`}><div><i style={{ left: `${Math.max(0, (a.auc - 0.5) * 200)}%` }}><b>{a.auc.toFixed(2)}</b></i></div><span>0.5, no difference</span><span>1.0, never alike</span></div>
      {(r.skipped.length > 0 || r.notes.length > 0) && <p className="fine">{r.skipped.length > 0 && `Left out: ${r.skipped.map((x) => `${x.name} (${x.why.replace(/^It /, 'it ').replace(/\.$/, '')})`).join(', ')}. `}{r.notes.join(' ')}</p>}</section>
  )
}
