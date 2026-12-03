import { VERSION } from './engine/version'

export default function App() {
  return (
    <main style={{ height: '100%', display: 'grid', placeItems: 'center' }}>
      <div style={{ textAlign: 'center' }}>
        <h1 style={{ fontWeight: 500, fontSize: 28 }}>Shiftlab</h1>
        <p style={{ color: 'var(--muted)', marginTop: 8 }}>
          SOC shift simulator, offline. Version {VERSION}
        </p>
      </div>
    </main>
  )
}
