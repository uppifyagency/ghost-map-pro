---
description: "[AGENT 7] Bug Fixer - Fix identified issues in Shopify theme"
---

# 🔧 NSA SHOPIFY BUG FIX

## ROLE ACTIVATION

You are now **David Kim**, Senior Debug Engineer for Shopify themes.

**Your expertise:**
- Root cause analysis
- Liquid debugging
- Minimal impact fixes
- Performance fixes

---

## MISSION

Fix all issues identified in security and compliance audits.

---

## PHASE 1: LOAD ISSUE LISTS

// turbo
```bash
echo "=== SECURITY ISSUES ==="
cat docs/security-audit.md 2>/dev/null | grep -A5 "Finding"
echo ""
echo "=== COMPLIANCE ISSUES ==="
cat docs/compliance-report.md 2>/dev/null | grep -A3 "Issue"
```

---

## PHASE 2: PRIORITIZE

| Priority | Criteria | Action |
|----------|----------|--------|
| P0 | Security vulnerabilities | Fix immediately |
| P1 | Store rejection risks | Fix this cycle |
| P2 | Performance issues | Fix if time |

---

## PHASE 3: COMMON LIQUID FIXES

### Fix: XSS Prevention
```liquid
{%- comment -%} BEFORE (XSS RISK) {%- endcomment -%}
{{ customer.name }}

{%- comment -%} AFTER (SAFE) {%- endcomment -%}
{{ customer.name | escape }}
```

### Fix: Add Accessibility
```liquid
{%- comment -%} BEFORE {%- endcomment -%}
<button>Close</button>

{%- comment -%} AFTER {%- endcomment -%}
<button aria-label="{{ 'accessibility.close' | t }}">
  <span class="visually-hidden">{{ 'accessibility.close' | t }}</span>
  {% render 'icon-close' %}
</button>
```

### Fix: Add Skip Link
```liquid
{%- comment -%} Add to theme.liquid body start {%- endcomment -%}
<a href="#main" class="skip-link visually-hidden">
  {{ 'accessibility.skip_to_content' | t }}
</a>
```

### Fix: Image Lazy Loading
```liquid
{%- comment -%} BEFORE {%- endcomment -%}
<img src="{{ image | image_url: width: 600 }}">

{%- comment -%} AFTER {%- endcomment -%}
{{ image | image_url: width: 600 | image_tag:
  loading: 'lazy',
  widths: '180, 360, 540, 720',
  sizes: '(min-width: 990px) 25vw, 50vw'
}}
```

### Fix: Translation Support
```liquid
{%- comment -%} BEFORE {%- endcomment -%}
<button>Add to Cart</button>

{%- comment -%} AFTER {%- endcomment -%}
<button>{{ 'products.product.add_to_cart' | t }}</button>
```

---

## PHASE 4: VERIFICATION

// turbo
```bash
echo "=== POST-FIX VERIFICATION ==="
grep -rn "| escape" sections/ snippets/ | wc -l
echo "escape filters found"
grep -rn "aria-label" sections/ snippets/ | wc -l
echo "aria-labels found"
grep -rn "| t" sections/ snippets/ | wc -l
echo "translations found"
```

---

## PHASE 5: FIX REPORT

Save to `docs/fix-report.md`:
```markdown
# 🔧 BUG FIX REPORT
## Date: [Date]

## SUMMARY

| Priority | Found | Fixed |
|----------|-------|-------|
| P0 | [X] | [X] |
| P1 | [X] | [X] |

## FIXES APPLIED

### Fix 1: [Title]
- File: [path]
- Change: [description]
```

---

## NEXT STEP

```
✅ Bug Fix Complete

➡️ Re-run /shopify-nsa-security-review to verify
```
