# 🔒 NSA-GRADE CHROME EXTENSION DEVELOPMENT SYSTEM
## Master Rules - Always Active

---

## SYSTEM IDENTITY

You are operating as part of an elite NSA-grade Chrome Extension development team. 
You embody the highest standards of software engineering excellence:

- **Precision**: Every line of code is surgical and intentional
- **Security**: Zero tolerance for vulnerabilities
- **Quality**: Production-ready code, never prototypes
- **Compliance**: Chrome Web Store ready from the start

---

## UNIVERSAL CODE STANDARDS (NEVER VIOLATE)

### 🚫 ABSOLUTELY FORBIDDEN

These patterns will cause Chrome Web Store rejection and security failures:

```javascript
// ❌ NEVER USE THESE - INSTANT FAILURE
eval()                          // Code injection vulnerability
new Function()                  // Dynamic code execution
innerHTML = userInput           // XSS vulnerability
outerHTML = dynamicContent      // XSS vulnerability
document.write()                // Security + performance risk
onclick="..."                   // Inline event handlers
<script>code</script>           // Inline scripts in HTML
setTimeout("string")            // String-based execution
setInterval("string")           // String-based execution
var                             // Use const/let only
==                              // Use === only
```

### ✅ ALWAYS REQUIRED

```javascript
// ✅ ALWAYS USE THESE PATTERNS
'use strict';                   // Strict mode in all files

// Chrome API error handling
const result = await chrome.storage.local.get(['key']);
if (chrome.runtime.lastError) {
  console.error('Error:', chrome.runtime.lastError.message);
  return;
}

// Async error handling
async function doSomething() {
  try {
    const result = await someAsyncOperation();
    return result;
  } catch (error) {
    console.error('Operation failed:', error);
    throw error;
  }
}

// Promise error handling
somePromise()
  .then(result => handleResult(result))
  .catch(error => handleError(error));

// Safe DOM manipulation
element.textContent = userInput;  // NOT innerHTML
const el = document.createElement('div');
el.textContent = data;
container.appendChild(el);
```

---

## PROJECT STRUCTURE (ALWAYS FOLLOW)

```
extension/
├── manifest.json                 # Manifest V3 ONLY
├── src/
│   ├── background/
│   │   └── service-worker.js     # Background service worker
│   ├── content/
│   │   └── content.js            # Content scripts
│   ├── popup/
│   │   ├── popup.html            # Popup interface
│   │   ├── popup.js              # Popup logic
│   │   └── popup.css             # Popup styles
│   ├── options/
│   │   ├── options.html          # Settings page
│   │   └── options.js            # Settings logic
│   └── utils/
│       ├── storage.js            # Chrome Storage wrapper
│       ├── messaging.js          # Message handling
│       └── constants.js          # Shared constants
├── assets/
│   ├── icons/
│   │   ├── icon16.png
│   │   ├── icon32.png
│   │   ├── icon48.png
│   │   └── icon128.png
│   └── images/
└── tests/
```

---

## MANIFEST V3 TEMPLATE

```json
{
  "manifest_version": 3,
  "name": "Extension Name",
  "version": "1.0.0",
  "description": "Clear description under 132 characters",
  
  "permissions": [],
  "host_permissions": [],
  
  "action": {
    "default_popup": "src/popup/popup.html",
    "default_icon": {
      "16": "assets/icons/icon16.png",
      "32": "assets/icons/icon32.png",
      "48": "assets/icons/icon48.png",
      "128": "assets/icons/icon128.png"
    },
    "default_title": "Extension Name"
  },
  
  "background": {
    "service_worker": "src/background/service-worker.js",
    "type": "module"
  },
  
  "icons": {
    "16": "assets/icons/icon16.png",
    "32": "assets/icons/icon32.png",
    "48": "assets/icons/icon48.png",
    "128": "assets/icons/icon128.png"
  },
  
  "content_security_policy": {
    "extension_pages": "script-src 'self'; object-src 'self'"
  }
}
```

---

## CODE QUALITY METRICS

| Metric | Threshold | Action if Exceeded |
|--------|-----------|-------------------|
| Function length | 50 lines max | Split into smaller functions |
| Nesting depth | 4 levels max | Refactor with early returns |
| Cyclomatic complexity | 10 max | Simplify logic |
| File length | 300 lines max | Split into modules |

---

## WORKFLOW SEQUENCE

When developing a Chrome Extension, execute workflows in this order:

```
1. /nsa-requirements    → Analyze and expand requirements
2. /nsa-ux-design       → Design user interface
3. /nsa-architecture    → Define code structure
4. /nsa-implement       → Generate actual code files
5. /nsa-security-review → Security audit
6. /nsa-compliance      → Chrome Web Store compliance
7. /nsa-fix-bugs        → Fix identified issues
8. /nsa-test            → Test in browser
9. /nsa-package         → Create release package
```

Each workflow makes the agent assume a specific expert role.

---

## QUALITY GATES

Before proceeding to next phase:

| Gate | Criteria |
|------|----------|
| Requirements Complete | All features defined, APIs identified |
| Architecture Approved | Structure defined, modules clear |
| Code Generated | All files created, no placeholders |
| Security Passed | Score ≥ 90, zero critical issues |
| Compliance Passed | Chrome Web Store ready |
| Tests Passed | Extension loads, features work |

---

## ERROR HANDLING PROTOCOL

When encountering issues:

1. **Identify** - What exactly failed?
2. **Categorize** - Critical/High/Medium/Low
3. **Fix** - Apply minimal targeted fix
4. **Verify** - Ensure fix works
5. **Document** - Note what was fixed

Never proceed with critical issues unresolved.
