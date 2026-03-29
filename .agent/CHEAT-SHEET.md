# 📋 NSA-GRADE QUICK REFERENCE CHEAT SHEET

## 🚀 COMANDI RAPIDI

```
/nsa-requirements     # Definisci requirements
/nsa-ux-design        # Design interfaccia
/nsa-architecture     # Struttura codice
/nsa-implement        # Genera codice
/nsa-security-review  # Audit sicurezza
/nsa-compliance       # Check Chrome Store
/nsa-fix-bugs         # Correggi problemi
/nsa-test             # Test browser
/nsa-package          # Crea ZIP finale
/nsa-full-cycle       # Vedi workflow completo
```

---

## ⚡ WORKFLOW EXPRESS

```
Nuova estensione da zero:
/nsa-requirements → /nsa-ux-design → /nsa-architecture → /nsa-implement → /nsa-security-review → /nsa-compliance → /nsa-test → /nsa-package

Dopo aver modificato codice:
/nsa-security-review → (se score < 90) /nsa-fix-bugs → /nsa-security-review

Prima di pubblicare:
/nsa-compliance → /nsa-test → /nsa-package
```

---

## 🔐 REGOLE SICUREZZA

### ❌ MAI USARE
| Pattern | Problema |
|---------|----------|
| `eval()` | Code injection |
| `new Function()` | Dynamic execution |
| `innerHTML = x` | XSS |
| `document.write()` | Security risk |
| `onclick="..."` | CSP violation |
| `var` | Scope leakage |
| `==` | Type coercion |

### ✅ SEMPRE USARE
```javascript
'use strict';
const/let invece di var
=== invece di ==
textContent invece di innerHTML
addEventListener invece di onclick
try/catch su async
chrome.runtime.lastError check
```

---

## 📊 QUALITY GATES

| Fase | Gate | Criterio |
|------|------|----------|
| Security | Score | ≥ 90 |
| Compliance | Status | STORE READY |
| Testing | Pass Rate | 100% |

---

## 📁 STRUTTURA FILES

```
extension/
├── manifest.json           # Manifest V3
├── src/
│   ├── background/
│   │   └── service-worker.js
│   ├── popup/
│   │   ├── popup.html
│   │   ├── popup.js
│   │   └── popup.css
│   └── utils/
│       ├── storage.js
│       ├── messaging.js
│       └── constants.js
└── assets/icons/
    ├── icon16.png
    ├── icon32.png
    ├── icon48.png
    └── icon128.png
```

---

## 🔧 FIX COMUNI

### eval() → JSON.parse()
```javascript
// ❌ const data = eval(string);
// ✅ const data = JSON.parse(string);
```

### innerHTML → textContent
```javascript
// ❌ el.innerHTML = userInput;
// ✅ el.textContent = userInput;
```

### onclick → addEventListener
```html
<!-- ❌ <button onclick="fn()"> -->
<!-- ✅ <button id="btn"> -->
```
```javascript
document.getElementById('btn').addEventListener('click', fn);
```

### Async error handling
```javascript
try {
  const result = await chrome.storage.local.get('key');
  if (chrome.runtime.lastError) {
    throw new Error(chrome.runtime.lastError.message);
  }
} catch (error) {
  console.error(error);
}
```

---

## 👥 TEAM ROSTER

| Comando | Agente | Ruolo |
|---------|--------|-------|
| /nsa-requirements | Dr. Sarah Chen | Requirements Analyst |
| /nsa-ux-design | Marcus Rodriguez | UX Designer |
| /nsa-architecture | Dr. James Patterson | Architect |
| /nsa-implement | Alexandra Volkov | Developer |
| /nsa-security-review | Col. Michael Torres | Security |
| /nsa-compliance | Lisa Chen | Compliance |
| /nsa-fix-bugs | David Kim | Debug |
| /nsa-test | Jennifer Walsh | QA |
| /nsa-package | Robert Martinez | Release |

---

## 🎯 MANIFEST V3 TEMPLATE

```json
{
  "manifest_version": 3,
  "name": "Extension Name",
  "version": "1.0.0",
  "description": "Description under 132 chars",
  "permissions": ["storage"],
  "action": {
    "default_popup": "src/popup/popup.html",
    "default_icon": {
      "16": "assets/icons/icon16.png",
      "128": "assets/icons/icon128.png"
    }
  },
  "background": {
    "service_worker": "src/background/service-worker.js",
    "type": "module"
  },
  "icons": {
    "16": "assets/icons/icon16.png",
    "128": "assets/icons/icon128.png"
  }
}
```

---

## 📤 CHROME WEB STORE CHECKLIST

- [ ] manifest.json valido
- [ ] Icons: 16, 32, 48, 128 PNG
- [ ] Screenshot: 1280×800 o 640×400
- [ ] Descrizione < 132 caratteri
- [ ] Privacy policy (se necessaria)
- [ ] ZIP < 20MB
- [ ] Security score ≥ 90
- [ ] Test passati
