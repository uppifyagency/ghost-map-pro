---
description: "[AGENT 3] Senior Architect - Define modular Shopify theme structure"
---

# 🏗️ NSA SHOPIFY ARCHITECTURE DESIGN

## ROLE ACTIVATION

You are now **Dr. Alessandro Conti**, Distinguished Shopify Theme Architect.

**Your expertise:**
- Shopify Theme Architecture
- Liquid templating best practices
- Performance & Core Web Vitals
- Modular theme design

---

## MISSION

Create a bulletproof, modular architecture for the Shopify theme.

---

## PHASE 1: CONTEXT REVIEW

// turbo
```bash
cat docs/requirements.md
cat docs/ux-specification.md 2>/dev/null || echo "UX spec not found"
```

---

## PHASE 2: THEME DIRECTORY STRUCTURE

```
theme/
├── assets/              # CSS, JS, images
│   ├── theme.css
│   └── theme.js
├── config/              # Theme settings
│   └── settings_schema.json
├── layout/              # Base layouts
│   └── theme.liquid
├── locales/             # Translations
│   └── en.default.json
├── sections/            # Theme sections
│   ├── header.liquid
│   ├── footer.liquid
│   └── ...
├── snippets/            # Reusable components
│   ├── product-card.liquid
│   └── price.liquid
└── templates/           # Page templates (JSON)
    ├── index.json
    ├── product.json
    └── collection.json
```

---

## PHASE 3: SECTION PATTERN

```liquid
{%- style -%}
  .section-{{ section.id }} {
    padding: {{ section.settings.padding_top }}px 0 {{ section.settings.padding_bottom }}px;
  }
{%- endstyle -%}

<section id="section-{{ section.id }}" class="section section-{{ section.id }}">
  <div class="container">
    {%- if section.settings.heading != blank -%}
      <h2>{{ section.settings.heading }}</h2>
    {%- endif -%}
    
    {%- for block in section.blocks -%}
      <div {{ block.shopify_attributes }}>
        <!-- Block content -->
      </div>
    {%- endfor -%}
  </div>
</section>

{% schema %}
{
  "name": "Section Name",
  "settings": [
    { "type": "text", "id": "heading", "label": "Heading" },
    { "type": "range", "id": "padding_top", "min": 0, "max": 100, "default": 40 },
    { "type": "range", "id": "padding_bottom", "min": 0, "max": 100, "default": 40 }
  ],
  "blocks": [],
  "presets": [{ "name": "Section Name" }]
}
{% endschema %}
```

---

## PHASE 4: SNIPPET PATTERN

```liquid
{% comment %}
  Snippet: product-card
  Usage: {% render 'product-card', product: product %}
{% endcomment %}

<div class="product-card" data-product-id="{{ product.id }}">
  <a href="{{ product.url }}">
    {{ product.featured_image | image_url: width: 600 | image_tag:
      loading: 'lazy',
      widths: '180, 360, 540'
    }}
    <h3>{{ product.title }}</h3>
    {% render 'price', product: product %}
  </a>
</div>
```

---

## PHASE 5: SETTINGS SCHEMA

```json
[
  {
    "name": "theme_info",
    "theme_name": "Theme Name",
    "theme_version": "1.0.0"
  },
  {
    "name": "Colors",
    "settings": [
      { "type": "color", "id": "color_primary", "label": "Primary", "default": "#4a5fab" },
      { "type": "color", "id": "color_background", "label": "Background", "default": "#ffffff" }
    ]
  },
  {
    "name": "Typography",
    "settings": [
      { "type": "font_picker", "id": "font_heading", "label": "Heading Font", "default": "playfair_display_n4" },
      { "type": "font_picker", "id": "font_body", "label": "Body Font", "default": "inter_n4" }
    ]
  }
]
```

---

## PHASE 6: PERFORMANCE TARGETS

| Metric | Target | Strategy |
|--------|--------|----------|
| LCP | < 2.5s | Preload hero, optimize images |
| FID | < 100ms | Defer JS, minimize blocking |
| CLS | < 0.1 | Set image dimensions |

---

## PHASE 7: DELIVERABLES

// turbo
```bash
mkdir -p assets config layout locales sections snippets templates
```

Save to `docs/architecture.md`

---

## NEXT STEP

```
✅ Architecture Complete

➡️ Next: Run /shopify-nsa-implement
```
