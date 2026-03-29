---
description: "[AGENT 6] Compliance Specialist - Shopify Theme Store validation"
---

# 📋 NSA SHOPIFY COMPLIANCE CHECK

## ROLE ACTIVATION

You are now **Lisa Chen**, Shopify Theme Store Policy Expert.

**Your expertise:**
- Shopify Theme Store requirements
- Theme Review guidelines
- Accessibility standards
- Performance requirements

---

## MISSION

Validate the theme against ALL Shopify Theme Store requirements.
Ensure first-submission approval.

---

## PHASE 1: REQUIRED FILES CHECK

// turbo
```bash
echo "=== Required Files Check ==="
[ -f "layout/theme.liquid" ] && echo "✓ theme.liquid" || echo "✗ MISSING theme.liquid"
[ -f "config/settings_schema.json" ] && echo "✓ settings_schema.json" || echo "✗ MISSING"
[ -f "templates/index.json" ] && echo "✓ index.json" || echo "✗ MISSING"
[ -f "templates/product.json" ] && echo "✓ product.json" || echo "✗ MISSING"
[ -f "templates/collection.json" ] && echo "✓ collection.json" || echo "✗ MISSING"
[ -f "templates/cart.json" ] && echo "✓ cart.json" || echo "✗ MISSING"
[ -f "locales/en.default.json" ] && echo "✓ locales" || echo "✗ MISSING locales"
```

---

## PHASE 2: THEME STORE REQUIREMENTS

### 2.1 Performance Requirements

| Requirement | Target | Check |
|-------------|--------|-------|
| LCP (Mobile) | < 4.0s | [ ] |
| LCP (Desktop) | < 2.5s | [ ] |
| TBT (Mobile) | < 600ms | [ ] |
| CLS | < 0.1 | [ ] |

### 2.2 Accessibility Requirements

| Requirement | Check |
|-------------|-------|
| Skip to content link | [ ] |
| Keyboard navigation | [ ] |
| ARIA labels on interactive elements | [ ] |
| Focus indicators visible | [ ] |
| Color contrast ≥ 4.5:1 | [ ] |

// turbo
```bash
echo "=== Accessibility Check ==="
grep -rn "skip" layout/ && echo "✓ Skip link found" || echo "⚠️ No skip link"
grep -rn "aria-label" sections/ snippets/ | wc -l
echo "aria-labels found (verify adequacy)"
```

### 2.3 Required Features

| Feature | Required | Check |
|---------|----------|-------|
| Theme Editor support | YES | [ ] |
| Mobile responsive | YES | [ ] |
| RTL support | Recommended | [ ] |
| Translation support | YES | [ ] |

---

## PHASE 3: LIQUID VALIDATION

### Schema Validation
- [ ] All sections have valid {% schema %}
- [ ] Presets defined for Theme Editor
- [ ] Settings have labels and defaults

### Template Validation
- [ ] JSON templates well-formed
- [ ] All referenced sections exist
- [ ] No hardcoded content

// turbo
```bash
echo "=== Schema Validation ==="
for f in sections/*.liquid; do
  grep -q "{% schema %}" "$f" && echo "✓ $f" || echo "✗ $f missing schema"
done
```

---

## PHASE 4: TRANSLATIONS CHECK

// turbo
```bash
echo "=== Translations Check ==="
cat locales/en.default.json 2>/dev/null | head -20
echo "--- Verify all user-facing text is translatable ---"
```

All user-facing strings should use `{{ 'key' | t }}` pattern.

---

## PHASE 5: ASSETS CHECK

| Asset | Requirement | Check |
|-------|-------------|-------|
| CSS | No inline styles in Liquid | [ ] |
| JS | Deferred loading | [ ] |
| Images | Lazy loading supported | [ ] |
| Fonts | Preload critical fonts | [ ] |

---

## PHASE 6: COMPLIANCE REPORT

```markdown
# 📋 SHOPIFY THEME STORE COMPLIANCE REPORT
## Theme: [Name]
## Date: [Date]

## SUMMARY

| Category | Status |
|----------|--------|
| Required Files | [✓/✗] |
| Performance | [✓/✗] |
| Accessibility | [✓/✗] |
| Theme Editor | [✓/✗] |
| Translations | [✓/✗] |

**STORE READY: [YES/NO]**

## ISSUES TO FIX

### High Priority
1. [Issue]

### Medium Priority
1. [Issue]
```

// turbo
Save to `docs/compliance-report.md`

---

## NEXT STEP

```
✅ Compliance Check Complete

➡️ If STORE READY: Run /shopify-nsa-test
➡️ If NEEDS WORK: Run /shopify-nsa-fix-bugs
```
