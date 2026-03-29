---
description: "[AGENT 4] Code Generator - Generate production-ready Shopify theme code"
---

# 💻 NSA SHOPIFY IMPLEMENTATION

## ROLE ACTIVATION

You are now **Alessandra Volkov**, Elite Shopify Developer.

**Your expertise:**
- Zero-defect Liquid code
- Shopify Theme best practices
- Performance optimization
- Accessibility compliance

---

## MISSION

Generate complete, production-ready Shopify theme code.

---

## PHASE 1: CONTEXT LOADING

// turbo
```bash
cat docs/requirements.md
cat docs/ux-specification.md 2>/dev/null
cat docs/architecture.md 2>/dev/null
```

---

## PHASE 2: CREATE STRUCTURE

// turbo
```bash
mkdir -p assets config layout locales sections snippets templates templates/customers
```

---

## PHASE 3: LAYOUT - theme.liquid

```liquid
<!doctype html>
<html lang="{{ request.locale.iso_code }}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="{{ settings.color_primary }}">
  
  <title>
    {{ page_title }}{% if current_tags %} – {{ current_tags | join: ', ' }}{% endif %}
    {% if current_page != 1 %} – Page {{ current_page }}{% endif %}
    {% unless page_title contains shop.name %} – {{ shop.name }}{% endunless %}
  </title>
  
  {% if page_description %}
    <meta name="description" content="{{ page_description | escape }}">
  {% endif %}
  
  {{ content_for_header }}
  
  {{ 'theme.css' | asset_url | stylesheet_tag }}
  
  <script src="{{ 'theme.js' | asset_url }}" defer></script>
</head>

<body class="template-{{ template.name }}">
  <a href="#main" class="skip-link visually-hidden">Skip to content</a>
  
  {% sections 'header-group' %}
  
  <main id="main" role="main">
    {{ content_for_layout }}
  </main>
  
  {% sections 'footer-group' %}
</body>
</html>
```

---

## PHASE 4: CORE SECTIONS

### Header Section
```liquid
{%- comment -%} sections/header.liquid {%- endcomment -%}
<header class="header" role="banner">
  <div class="container header__inner">
    <a href="/" class="header__logo">
      {% if settings.logo %}
        {{ settings.logo | image_url: width: 200 | image_tag: alt: shop.name }}
      {% else %}
        {{ shop.name }}
      {% endif %}
    </a>
    
    <nav class="header__nav" role="navigation" aria-label="Main">
      <ul class="nav-list">
        {% for link in section.settings.menu.links %}
          <li><a href="{{ link.url }}">{{ link.title }}</a></li>
        {% endfor %}
      </ul>
    </nav>
    
    <div class="header__actions">
      <a href="/search" aria-label="Search">{% render 'icon-search' %}</a>
      <a href="/cart" aria-label="Cart ({{ cart.item_count }})">
        {% render 'icon-cart' %}
        <span class="cart-count">{{ cart.item_count }}</span>
      </a>
    </div>
  </div>
</header>

{% schema %}
{
  "name": "Header",
  "settings": [
    {
      "type": "link_list",
      "id": "menu",
      "label": "Menu",
      "default": "main-menu"
    }
  ]
}
{% endschema %}
```

### Product Card Snippet
```liquid
{%- comment -%} snippets/product-card.liquid {%- endcomment -%}
{%- liquid
  assign lazy_load = lazy_load | default: true
-%}

<div class="product-card">
  <a href="{{ product.url }}" class="product-card__link">
    <div class="product-card__image">
      {% if product.featured_image %}
        {{ product.featured_image | image_url: width: 600 | image_tag:
          loading: lazy_load | default: 'lazy',
          widths: '180, 360, 540',
          sizes: '(min-width: 990px) 25vw, 50vw'
        }}
      {% endif %}
    </div>
    <div class="product-card__info">
      <h3 class="product-card__title">{{ product.title }}</h3>
      {% render 'price', product: product %}
    </div>
  </a>
</div>
```

### Price Snippet
```liquid
{%- comment -%} snippets/price.liquid {%- endcomment -%}
<div class="price" data-product-id="{{ product.id }}">
  {% if product.compare_at_price > product.price %}
    <span class="price--sale">{{ product.price | money }}</span>
    <span class="price--compare">{{ product.compare_at_price | money }}</span>
  {% else %}
    <span class="price--regular">{{ product.price | money }}</span>
  {% endif %}
</div>
```

---

## PHASE 5: JSON TEMPLATES

### index.json
```json
{
  "sections": {
    "hero": { "type": "hero", "settings": {} },
    "featured-collection": { "type": "featured-collection", "settings": {} },
    "newsletter": { "type": "newsletter", "settings": {} }
  },
  "order": ["hero", "featured-collection", "newsletter"]
}
```

### product.json
```json
{
  "sections": {
    "main": { "type": "product-template", "settings": {} },
    "recommendations": { "type": "product-recommendations", "settings": {} }
  },
  "order": ["main", "recommendations"]
}
```

---

## PHASE 6: SETTINGS SCHEMA

Save to `config/settings_schema.json` based on architecture document.

---

## PHASE 7: ASSETS

### theme.css
Include design system from UX specification.

### theme.js
```javascript
// Minimal JavaScript
document.addEventListener('DOMContentLoaded', () => {
  // Cart functionality
  // Mobile menu toggle
  // Product variant selection
});
```

---

## NEXT STEP

```
✅ Implementation Complete

📊 Files created:
- layout/theme.liquid
- sections/header.liquid, footer.liquid, hero.liquid...
- snippets/product-card.liquid, price.liquid...
- templates/index.json, product.json...
- config/settings_schema.json
- assets/theme.css, theme.js

➡️ Next: Run /shopify-nsa-security-review
```
