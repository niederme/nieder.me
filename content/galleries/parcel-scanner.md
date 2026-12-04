---
title: "Parcel Scanner"
slug: "parcel-scanner"
subheading: "Design & engineering of a Claude routine, 2026"
cover: null
links: []
---

## 01

- Image: `assets/images/projects/parcel-scanner/hero.jpg`
- Alt: A magnifying glass over a barcode on a letter in an open envelope, tied with red string to a kraft parcel marked with a location pin, on an apricot background.

**By the time I open Parcel, my packages are already there.**

I used to search Gmail for shipping emails, copy each tracking number, and add it to Parcel by hand. Now Parcel Scanner checks my inbox every hour and automatically adds new shipments, even when my Mac is asleep.

## 02

- Image: `assets/images/projects/parcel-scanner/parcel-mac.jpg`
- Alt: Parcel for Mac showing a sample Fieldwork Supply delivery, its FedEx tracking history, and a map of the route.

**When will it get here?**

I can open Parcel and see that my Fieldwork Supply order just left Edison, New Jersey. It’s due tomorrow morning between 7:30 and 11:30. I still haven’t opened the shipping email.

## 03

- Image: `assets/images/projects/parcel-scanner/closing.jpg`
- Alt: The Parcel Scanner app icon, a parcel with a red mail envelope, above the name and the line "From Gmail to Parcel, automatically."

**Every store writes its shipping emails differently.**

Some stores put the tracking number in the email. Others tuck it behind a “Track package” button. Claude reads the message, follows the link when needed, and figures out which carrier has the package.

A small Python helper checks the tracking number and adds the delivery to Parcel if it’s new.
