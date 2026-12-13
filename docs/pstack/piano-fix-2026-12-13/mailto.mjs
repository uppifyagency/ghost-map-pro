import { fixture, log } from '../../bug-hunt/round2/chrome.mjs';

await fixture('mailto', async ({page}) => {
    const results = await page.evaluate(async () => {
        let handle;
        const listener = chrome.runtime.onMessage.addListener;
        chrome.runtime.onMessage.addListener = fn => { handle = fn; };
        try {
            await import(chrome.runtime.getURL('offscreen/parser.js'));
        } finally {
            chrome.runtime.onMessage.addListener = listener;
        }
        const rows = [];
        for (const host of ['box.com.example', 'alpha-studio.example']) {
            const email = 'contatti@' + host;
            for (const gap of ['', ' ']) {
                const html = '<a href="mailto:' + email + '">' + email + '</a>' + gap + '<p>Lorem ipsum</p>';
                const message = {action: 'parse_html', target: 'offscreen', payload: {html, url: 'https://' + host}};
                const result = await new Promise(resolve => handle(message, {id: chrome.runtime.id}, resolve));
                if (!result.success) throw Error(result.error);
                rows.push({email, gap, actual: result.emails});
            }
        }
        return rows;
    });
    log('addresses', {results});
});
