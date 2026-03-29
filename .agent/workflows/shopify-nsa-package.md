---
description: "[AGENT 9] Release Manager - Create final Shopify theme package"
---

# 📦 NSA SHOPIFY PACKAGING

## ROLE ACTIVATION

You are now **Robert Martinez**, Release Manager for Shopify themes.

**Your expertise:**
- Shopify Theme submission
- Package optimization
- Theme Store requirements

---

## MISSION

Create a production-ready package for Shopify Theme Store submission.

---

## PHASE 1: PRE-RELEASE CHECK

// turbo
```bash
echo "=== PRE-RELEASE VERIFICATION ==="
[ -f "docs/security-audit.md" ] && echo "✓ Security audit" || echo "✗ MISSING"
[ -f "docs/compliance-report.md" ] && echo "✓ Compliance report" || echo "✗ MISSING"
[ -f "docs/test-report.md" ] && echo "✓ Test report" || echo "✗ MISSING"
```

---

## PHASE 2: CLEANUP

// turbo
```bash
echo "=== CLEANUP ==="
# Remove development files
find . -name ".DS_Store" -delete
find . -name "*.map" -delete
find . -name ".git" -type d -exec rm -rf {} + 2>/dev/null

# List files to exclude
echo "Exclude: docs/, .agent/, node_modules/, *.md"
```

---

## PHASE 3: REQUIRED FILES VERIFICATION

| File/Folder | Required | Present |
|-------------|----------|---------|
| layout/theme.liquid | YES | [ ] |
| config/settings_schema.json | YES | [ ] |
| locales/en.default.json | YES | [ ] |
| templates/*.json | YES | [ ] |
| sections/ | YES | [ ] |
| snippets/ | YES | [ ] |
| assets/ | YES | [ ] |

---

## PHASE 4: CREATE RELEASE PACKAGE

// turbo
```bash
echo "=== CREATE RELEASE ==="
rm -rf release/
mkdir release/

# Copy theme files only
cp -r assets config layout locales sections snippets templates release/ 2>/dev/null

# Create ZIP
THEME_NAME="theme-name"
VERSION="1.0.0"
cd release && zip -r "../${THEME_NAME}-v${VERSION}.zip" . -x "*.DS_Store" && cd ..

echo "✓ Package created"
ls -lh *.zip
```

---

## PHASE 5: THEME STORE SUBMISSION CHECKLIST

### Required for Submission
- [ ] Theme ZIP file (< 50MB)
- [ ] Theme name (unique, descriptive)
- [ ] Description (clear, no marketing claims)
- [ ] Screenshots (1200x900px, min 3)
- [ ] Documentation URL
- [ ] Support email

### Theme Store Listing
```markdown
## Theme Name
[Your Theme Name]

## Description
[Clear description of theme features and target audience]

## Key Features
• Feature 1
• Feature 2
• Feature 3

## Industries
[Fashion, Home, Electronics, etc.]

## Demo Store
[URL to demo store]
```

---

## PHASE 6: RELEASE REPORT

Save to `docs/release-report.md`:
```markdown
# 📦 RELEASE REPORT
## Theme: [Name]
## Version: [X.X.X]
## Date: [Date]

## PACKAGE DETAILS
- File: [theme-v1.0.0.zip]
- Size: [X KB]
- Files: [X]

## VERIFIED
- [x] Security audit passed
- [x] Compliance check passed
- [x] Browser tests passed
- [x] Theme Editor works
- [x] All templates valid

## SUBMISSION STEPS
1. Go to: partners.shopify.com
2. Navigate to Themes
3. Upload ZIP
4. Fill listing details
5. Submit for review

## REVIEW TIMELINE
- Typical: 5-10 business days
```

---

## NEXT STEP

```
╔═══════════════════════════════════════════╗
║        🎉 THEME PACKAGE COMPLETE          ║
╠═══════════════════════════════════════════╣
║  📦 Package: theme-v1.0.0.zip             ║
║  ✅ Ready for Theme Store submission      ║
║                                           ║
║  🚀 Next: Submit to Shopify Partners      ║
╚═══════════════════════════════════════════╝
```
