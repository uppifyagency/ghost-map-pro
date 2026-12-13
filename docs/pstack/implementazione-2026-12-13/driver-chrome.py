"""Drive the campaign CLI with a fresh offline Chrome for each outcome."""
import csv
import os
from pathlib import Path
import socket
import subprocess
import tempfile

here = Path(__file__).resolve().parent
for mode in ('empty', 'paused'):
    env = os.environ.copy()
    env['PAUSED'] = '1' if mode == 'paused' else ''
    with tempfile.TemporaryDirectory(prefix='ghost-cli-') as tmp:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        output = Path(tmp) / 'result.csv'
        result = subprocess.run(['node', '--import', here / 'driver-offline.mjs', 'scripts/icp-area-run.mjs',
            '--port', str(port), '--profile', str(Path(tmp) / 'profile'), '--skipSourcing', '1',
            '--out', output, '--swLog', str(Path(tmp) / 'worker.log'), '--extractWebsites','1',
            '--scrapeMinutes','1','--websiteMinutes','1'], env=env, capture_output=True, text=True, timeout=100)
        print(mode, result.returncode, result.stdout)
        if result.returncode != (3 if mode == 'paused' else 0):
            raise RuntimeError(result.stderr)
        with output.open(encoding='utf-8-sig', newline='') as stream:
            records = list(csv.DictReader(stream))
        sites = {r['Website'] for r in records}
        expected = {'https://x.com/fixture-offline'} if mode == 'empty' else {'https://one.example', 'https://two.example'}
        if len(records) != len(expected) or sites != expected:
            raise RuntimeError(f'unexpected rows: {sites}')
        if mode == 'paused' and 'email paused by user' not in result.stdout:
            raise RuntimeError('wrong reason for partial export')
        states = [r['Scrape Status'] for r in records]
        if states != (['pending', 'pending'] if mode == 'paused' else ['skipped_invalid_url']):
            raise RuntimeError(f'unexpected status: {states}')
        print(mode, states)
