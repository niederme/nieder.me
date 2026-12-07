(() => {
  // Let breakpoint changes ease (see "Responsive snaps" in home.css), but only after first paint.
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add("can-animate")));
  const dialog = document.querySelector(".project-gallery");
  const headerIcon = dialog.querySelector(".gallery-sidebar-head .project-icon");
  const heading = dialog.querySelector("h2");
  const description = dialog.querySelector(".gallery-description");
  const subhead = dialog.querySelector(".gallery-subhead");
  const links = dialog.querySelector(".gallery-sidebar-copy > .gallery-links");
  const images = dialog.querySelector(".gallery-images");
  const footer = dialog.querySelector(".gallery-footer");
  const thumbs = dialog.querySelector(".gallery-thumbs");
  const counter = dialog.querySelector(".gallery-counter");
  const slideText = dialog.querySelector(".gallery-caption-text");
  const previous = dialog.querySelector(".gallery-prev");
  const next = dialog.querySelector(".gallery-next");
  const projectLinks = [...document.querySelectorAll("a[data-project]")];
  let slides = [];
  let index = 0;
  let opener;

  // Galleries live at clean paths: /<path>/ for the first slide and /<path>/<n> for the others,
  // under whatever folder serves the homepage (/, /2026b/, a local preview). See docs/gallery-urls.md.
  // The page's <base> is that folder, and each project card links to its gallery's path.
  const basePath = new URL(document.baseURI).pathname;
  const galleryPath = link => new URL(link.href).pathname.slice(basePath.length).replace(/\/$/, "");

  function galleryUrl(link, number) {
    return basePath + galleryPath(link) + "/" + (number > 1 ? number : "");
  }

  function currentRoute() {
    const bySlug = slug => projectLinks.find(link => link.dataset.project === slug || galleryPath(link) === slug);
    let route;
    // Older links still work and are rewritten to the clean path: /?gallery=slug&slide=n and #gallery/slug/n.
    const legacyHash = location.hash.match(/^#gallery\/([\w-]+)(?:\/(\d+))?$/);
    const params = new URLSearchParams(location.search);
    if (legacyHash) {
      route = { link: bySlug(legacyHash[1]), slide: Number(legacyHash[2] || 1), legacy: true };
    } else if (params.has("gallery")) {
      route = { link: bySlug(params.get("gallery")), slide: Number(params.get("slide") || 1), legacy: true };
    } else {
      const path = location.pathname.startsWith(basePath) ? location.pathname.slice(basePath.length) : "";
      const match = path.match(/^([\w-]+)\/?(?:(\d+)\/?)?$/);
      route = { link: match && projectLinks.find(link => galleryPath(link) === match[1]), slide: Number(match?.[2] || 1) };
    }
    if (route.legacy && route.link) {
      history.replaceState(history.state, "", galleryUrl(route.link, route.slide));
    }
    return route;
  }

  // Dialog autofocus and focus restoration can match :focus-visible after a touch.
  document.addEventListener("pointerdown", event => {
    if (event.target.closest(".project, .project-gallery")) {
      document.body.classList.add("gallery-pointer-input");
    }
  }, true);
  document.addEventListener("keydown", () => {
    document.body.classList.remove("gallery-pointer-input");
  }, true);

  function updateThumbEdges() {
    thumbs.classList.toggle("has-previous", thumbs.scrollLeft > 1);
    thumbs.classList.toggle("has-next", thumbs.scrollWidth - thumbs.clientWidth - thumbs.scrollLeft > 1);
  }
  thumbs.addEventListener("scroll", updateThumbEdges, { passive: true });
  new ResizeObserver(updateThumbEdges).observe(thumbs);

  // Fade the links and caption at whichever edge has more to scroll to (the same treatment as Shorterline's schedule).
  const copy = dialog.querySelector(".gallery-sidebar-copy");
  function updateCopyEdges() {
    copy.classList.toggle("up", copy.scrollTop > 1);
    copy.classList.toggle("down", copy.scrollTop + copy.clientHeight < copy.scrollHeight - 1);
  }
  copy.addEventListener("scroll", updateCopyEdges, { passive: true });
  const copyObserver = new ResizeObserver(updateCopyEdges);
  copyObserver.observe(copy);
  copyObserver.observe(links);
  copyObserver.observe(dialog.querySelector(".gallery-caption"));
  copyObserver.observe(description);

  function selectSlide(position) {
    if (position < 0 || position >= slides.length) return;
    index = position;
    slides.forEach(({ image, thumbnail }, i) => {
      const selected = i === index;
      if (image) {
        image.classList.toggle("current", selected);
        image.setAttribute("aria-hidden", String(!selected));
      }
      if (thumbnail) thumbnail.setAttribute("aria-current", String(selected));
    });
    // A caption may be one run of text or several <p> paragraphs; a plain run gets wrapped in a single paragraph.
    const caption = slides[index].caption?.cloneNode(true);
    if (caption && !caption.querySelector("p")) {
      const paragraph = document.createElement("p");
      paragraph.append(...caption.childNodes);
      caption.append(paragraph);
    }
    slideText.replaceChildren(...(caption ? caption.children : []));
    copy.scrollTop = 0;
    updateCopyEdges();
    counter.textContent = [index + 1, slides.length].map(n => String(n).padStart(2, "0")).join(" / ");
    // Disabling the focused arrow can drop keyboard focus out of the dialog.
    const focused = document.activeElement;
    previous.disabled = index === 0;
    next.disabled = index === slides.length - 1;
    if (focused === next && next.disabled && !previous.disabled) {
      previous.focus({ preventScroll: true });
    } else if (focused === previous && previous.disabled && !next.disabled) {
      next.focus({ preventScroll: true });
    }
    // Reveal the selection within the strip without moving the description or the page.
    const selectedThumb = slides[index].thumbnail;
    if (selectedThumb) {
      const item = selectedThumb.getBoundingClientRect();
      const strip = thumbs.getBoundingClientRect();
      if (item.right > strip.right - 14) thumbs.scrollLeft += item.right - strip.right + 14;
      else if (item.left < strip.left + 14) thumbs.scrollLeft += item.left - strip.left - 14;
      updateThumbEdges();
    }
    // Out-of-range slide numbers (/girolle/0, /girolle/99) land on the nearest slide, and the address follows.
    const url = galleryUrl(opener, index + 1);
    if (location.pathname + location.search + location.hash !== url) history.replaceState(history.state, "", url);
  }

  function openGallery(link) {
    const content = document.getElementById("gallery-" + link.dataset.project).content.cloneNode(true);
    const icon = link.querySelector(".project-icon");
    const name = link.querySelector("strong").firstChild.textContent.trim();
    opener = link;
    headerIcon.replaceChildren(...icon.cloneNode(true).children);
    heading.textContent = name;
    // The subheading stays with the title. Project links scroll with the caption.
    const info = content.querySelector(".gallery-info");
    const infoSubhead = info.querySelector(".gallery-subhead");
    const infoLinks = info.querySelector(".gallery-links");
    subhead.textContent = infoSubhead ? infoSubhead.textContent : "";
    links.replaceChildren(...(infoLinks ? infoLinks.children : []));
    infoSubhead?.remove();
    infoLinks?.remove();
    description.replaceChildren(...(info.textContent.trim() ? [info] : []));
    images.replaceChildren();
    thumbs.replaceChildren();
    const figures = [...content.querySelectorAll("figure")];
    slides = figures.map((figure, i) => {
      const image = figure.querySelector("img");
      const caption = figure.querySelector("figcaption");
      let thumbnail;
      if (image) {
        images.append(image);
        if (figures.length > 1) {
          thumbnail = document.createElement("button");
          thumbnail.type = "button";
          thumbnail.setAttribute("aria-label", "Image " + (i + 1) + ". " + image.alt);
          const preview = image.cloneNode();
          preview.alt = "";
          thumbnail.append(preview);
          thumbnail.addEventListener("click", () => selectSlide(i));
          thumbs.append(thumbnail);
        }
      } else {
        images.append(icon.cloneNode(true));
      }
      return { image, caption, thumbnail };
    });
    footer.hidden = slides.length === 1;
    if (!dialog.open) dialog.showModal();
    thumbs.scrollLeft = 0;
    dialog.scrollTop = 0;
  }

  function syncGallery() {
    const route = currentRoute();
    const link = route.link;
    if (link) {
      if (!dialog.open || opener !== link) openGallery(link);
      const number = Math.max(1, Math.min(slides.length, route.slide || 1));
      selectSlide(number - 1);
    } else if (dialog.open) {
      dialog.close();
    }
  }

  function closeGallery() {
    if (history.state?.galleryFromHome === opener.dataset.project) {
      history.back();
    } else {
      // A direct gallery visit has no homepage entry to go back to.
      history.replaceState(null, "", basePath);
      syncGallery();
      // Reveal the card before the close handler restores focus without scrolling.
      opener.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }

  projectLinks.forEach(link => {
    link.addEventListener("click", event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.pushState({ galleryFromHome: link.dataset.project }, "", galleryUrl(link, 1));
      syncGallery();
    });
  });
  window.addEventListener("popstate", syncGallery);
  window.addEventListener("hashchange", syncGallery);
  window.addEventListener("pageshow", syncGallery);
  syncGallery();
  previous.addEventListener("click", () => selectSlide(index - 1));
  next.addEventListener("click", () => selectSlide(index + 1));
  dialog.querySelector(".gallery-close").addEventListener("click", closeGallery);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    closeGallery();
  });
  dialog.addEventListener("keydown", event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      selectSlide(index + (event.key === "ArrowLeft" ? -1 : 1));
    }
  });
  function outsideDialog(event) {
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
  }
  let pressedBackdrop = false;
  dialog.addEventListener("pointerdown", event => { pressedBackdrop = outsideDialog(event); });
  dialog.addEventListener("click", event => {
    if (pressedBackdrop && outsideDialog(event)) closeGallery();
    pressedBackdrop = false;
  });

  let swipeStart = null;
  // Only the image stage handles swipes. Text and thumbnails scroll natively.
  dialog.addEventListener("touchstart", event => {
    swipeStart = null;
    if (event.touches.length !== 1 || !images.contains(event.target)) return;
    const touch = event.touches[0];
    swipeStart = { x: touch.clientX, y: touch.clientY, atTop: dialog.scrollTop <= 1, axis: null };
  }, { passive: true });
  dialog.addEventListener("touchmove", event => {
    if (!swipeStart) return;
    if (event.touches.length !== 1 || !event.cancelable) {
      swipeStart = null;
      return;
    }
    if (!swipeStart.axis) {
      const touch = event.touches[0];
      const dx = Math.abs(touch.clientX - swipeStart.x);
      const dy = touch.clientY - swipeStart.y;
      if (Math.max(dx, Math.abs(dy)) < 8) return;
      if (slides.length > 1 && dx > 1.5 * Math.abs(dy)) swipeStart.axis = "horizontal";
      else if (swipeStart.atTop && dy > 1.5 * dx) swipeStart.axis = "down";
      else {
        swipeStart = null;
        return;
      }
    }
    event.preventDefault();
  }, { passive: false });
  dialog.addEventListener("touchend", event => {
    if (!swipeStart) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - swipeStart.x;
    const dy = touch.clientY - swipeStart.y;
    if (swipeStart.axis === "horizontal" && Math.abs(dx) >= 48 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
      selectSlide(index + (dx < 0 ? 1 : -1));
    } else if (swipeStart.axis === "down" && dy >= 72 && dy > 1.5 * Math.abs(dx)) {
      closeGallery();
    }
    swipeStart = null;
  }, { passive: true });
  dialog.addEventListener("touchcancel", () => { swipeStart = null; });
  dialog.addEventListener("close", () => {
    swipeStart = null;
    opener?.focus({ preventScroll: true });
  });
})();
