"""Enumerate literal controls, worker cases and campaign entrypoints on the checked-out tree."""
from pathlib import Path
import re
root = Path(__file__).resolve().parents[2]
features = root/'.cursor/skills/verify-ghost-map/features'
mapping = {
1:'getStartedBtn',2:'goToExtractBtn goToExportBtn get_stats',3:'startBtn stopBtn',
4:'business_found business_enrichment selector_telemetry detail_fetcher_kill_switch',
5:'areaSearchBtn closeAreaSearchBtn turboModeToggle areaSearchCity areaSearchRadiusRange areaSearchRadius areaSearchKeywords parallelTabsSelect areaSearchSpacing',
6:'start_area_search pause_area_search resume_area_search stop_area_search get_area_search_status save_business_batch cancelAreaSearchBtn pauseAreaSearchBtn startAreaSearchBtn',
7:'import_url_batch importFileInput btnImportFile btnClearImport btnConfirmImport',
8:'extractWebsitesBtn pauseWebsiteBtn extract_missing_websites pause_website_extraction resume_website_extraction stop_website_extraction get_website_extraction_status get_businesses_without_website',
9:'emailBtn stopEmailBtn start_email_scraping stop_email_scraping resume_email_scraping',
10:'liveStatsToggle toggleActivityBtn get_live_stats get_autoscaler_stats get_performance_stats log_message',
11:'retryFailedBtn viewFailedBtn closeFailedModalBtn exportFailedBtn retryFailedFromModalBtn closeFailedModalFooterBtn failedModalRetryBtn retry_failed_businesses get_failed_jobs retry_failed_jobs get_failed_businesses_count get_failed_businesses',
12:'get_all_businesses',13:'exportCsvBtn export_data',14:'exportMdBtn export_emails_markdown',
15:'settingsBtn closeSettingsBtn settingRateLimit settingMaxConcurrent settingTimeout cancelSettingsBtn saveSettingsBtn update_config update_settings',
16:'opportuniEnabled opportuniEndpoint opportuniToken opportuniSyncNowBtn sync_to_opportuni',
17:'storageDetailsBtn closeStorageModalBtn clearOldEmailedBtn clearOldBusinessesBtn refreshStorageDetailsBtn closeStorageModalFooterBtn delete_business delete_business_batch get_old_emailed_business_ids get_old_business_ids',
18:'globalResetBtn resetBtn confirmClearAllBtn clear_data factory_reset',
19:'ping heartbeat drain_save_dead_letter get_queue_status',
20:'api_get_businesses api_get_business api_get_stats api_get_version api_health_check api_get_key api_regenerate_key',
21:'export_urls api_export_json api_export_csv api_export_markdown api_register_webhook api_unregister_webhook api_list_webhooks',
22:'icp-province-matrix icp-area-run icp-campaign-run',
23:'icp-merge-exports icp-geo-enrich icp-region-filter icp-gate-audit',
24:'icp-site-signals icp-vies-identity icp-cert-funnel icp-mail-list'}
owners = {key:f'F{n:02}' for n, keys in mapping.items() for key in keys.split()}
seen=set()
def row(key,path,line):
    seen.add(key)
    feature=owners[key]
    assert (features/(feature+'.md')).exists()
    return f'| [{feature}](../../.cursor/skills/verify-ghost-map/features/{feature}.md) | `{key}` | [{path} · {line}](../../{path}#L{line}) |'
def table(title,rows):
    print(f'\n## {title} ({len(rows)})\n\n| Percorso | Identificatore | Sorgente |\n|---|---|---|')
    print('\n'.join(sorted(rows)))
print('# Inventario a 1d362ad\n\nAssociazioni per responsabilità funzionale. Includono comandi interni, storici e privi di pulsante. La presenza di un ramo non garantisce che la UI lo chiami. Gli elementi senza ID, le intestazioni di fase, il riquadro Failed, i collegamenti dinamici e i due tab delle preferenze sono trattati nelle [schede](../../.cursor/skills/verify-ghost-map/features/README.md).')
rows=[]
for path in ['ui/welcome.html','ui/sidepanel.html','ui/area-search-modal.js','ui/failed-modal.js','ui/storage-modal.js']:
    s=(root/path).read_text()
    for m in re.finditer(r'<(?:button|select|textarea|input|a)\b[^>]*?\bid="([^"]+)"',s):
        rows.append(row(m[1],path,s[:m.start()].count('\n')+1))
table('Controlli e collegamenti con ID letterale',rows)
api=dict(re.findall(r"(API_\w+): '([^']+)'",(root/'lib/ExportAPI.js').read_text()))
path='background/index.js'
rows=[]
for line,s in enumerate((root/path).read_text().splitlines(),1):
    m=re.match(r"\s*case (?:'([^']+)'|API_MESSAGE_TYPES\.(\w+)):",s)
    if m: rows.append(row(m[1] or api[m[2]],path,line))
table('Azioni nello switch del servizio',rows)
table('Comandi ICP',[row(p.stem,p.relative_to(root),1) for p in (root/'scripts').glob('icp-*.mjs')])
assert seen==set(owners), set(owners)-seen
