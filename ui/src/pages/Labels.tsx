import { Printer } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'wouter'
import { api, Device } from '../api'
import { getServer } from '../platform'
import { Head, Icon, Note, Tabs } from '../ui'

type Size = 'roll' | 'a4'

export function Labels() {
  const [search] = useSearchParams()
  const ids = search.get('ids') ?? ''
  const [size, setSize] = useState<Size>('roll')
  const [labels, setLabels] = useState<{ device: Device; qr: string }[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    (async () => {
      const server = await getServer()
      setLabels(await Promise.all(ids.split(',').filter(Boolean).slice(0, 240).map(async (id) => {
        const device = await api<Device>('GET', `~/devices/${id}/`)
        const qr = await QRCode.toString(`${server}/d/${encodeURIComponent(device.inventory_number)}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' })
        return { device, qr: `data:image/svg+xml;utf8,${encodeURIComponent(qr)}` }
      })))
    })().catch((e) => setError(e.message))
  }, [ids])
  return (
    <>
      <style>{size === 'roll' ? '@page { size: 62mm 29mm; margin: 0 }' : '@page { size: A4; margin: 8.5mm 0 }'}</style>
      <Head back={['/geraete', 'Geräte']} title="Etiketten">
        <button className="primary" disabled={!labels?.length} onClick={() => window.print()}><Icon of={Printer} />Drucken</button>
      </Head>
      <div className="tools"><Tabs label="Format" value={size} onChange={setSize} options={[['roll', 'Rolle 62 × 29 mm'], ['a4', 'A4-Bogen 70 × 35 mm']]} /></div>
      {error && <Note bad>{error}</Note>}
      <div className={`labels ${size}`}>
        {labels?.map(({ device, qr }) => (
          <div className="label" key={device.id}>
            <img src={qr} alt={`QR-Code für ${device.inventory_number}`} />
            <div><b>{device.inventory_number}</b><span>{device.article_name}</span>{device.serial_number && <span>SN {device.serial_number}</span>}</div>
          </div>
        ))}
      </div>
    </>
  )
}
