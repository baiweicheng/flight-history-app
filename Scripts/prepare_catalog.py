#!/usr/bin/env python3
"""Build the offline catalog from an OurAirports airports.csv download. No runtime network use."""
import argparse, csv, datetime, json, hashlib
from pathlib import Path
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', type=Path)
parser.add_argument('--retrieved', type=datetime.date.fromisoformat, required=True,
                    help='Actual ISO calendar date on which the input snapshot was retrieved')
args = parser.parse_args()
source, retrieved = args.source, args.retrieved.isoformat()
version = 'OurAirports-' + retrieved
rows = []
for a in csv.DictReader(source.open(encoding='utf-8-sig', newline='')):
    try:
        lat, lon = float(a['latitude_deg']), float(a['longitude_deg'])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180): continue
    except ValueError: continue
    rows.append(dict(id=a['id'], ident=a['ident'], iata=a['iata_code'] or None,
                     name=a['name'], city=a['municipality'], country=a['iso_country'],
                     latitude=lat, longitude=lon, kind=a['type'], sourceVersion=version))
rows.sort(key=lambda a: (a['kind'] != 'large_airport', a['name']))
assert len({a['id'] for a in rows}) == len(rows)
Path('public/data/airports.json').write_text(json.dumps(rows, ensure_ascii=False, separators=(',', ':')))
Path('public/data/catalog-provenance.json').write_text(json.dumps(dict(
    source='https://ourairports.com/data/', download='https://davidmegginson.github.io/ourairports-data/airports.csv',
    retrieved=retrieved, version=version, records=len(rows), license='Public domain',
    sourceSHA256=hashlib.sha256(source.read_bytes()).hexdigest()), indent=2))
print(f'Bundled {len(rows)} airports, including closed and historical entries')
