# Gallery copy

One file per project gallery on the homepage. Each mirrors a `<template id="gallery-<slug>">` block in `/index.html` and is the copy reference for that gallery: title, subheading, links, and every slide's image, alt text, and caption.

`index.html` is still what the site renders. These files are not built into the page, so when a caption changes in one place, update the other to match.

## Format

- Front matter: `title`, `slug`, an optional `path` (the gallery's URL, `/<path>/`, when it can't be the slug; see `docs/gallery-urls.md`), `subheading`, `cover` (homepage card image, or `null` for cards without one), and `links` as `{label, url}` pairs.
- One `## NN` section per slide, in gallery order: the image path (without the `?v=` cache-buster), the alt text, then the caption.
- Captions are Markdown. The bold lead is `**…**`, and paragraphs are separated by a blank line.
