---
title: "Parcel Scanner"
slug: "parcel-scanner"
subheading: "Design & engineering of a Claude routine, 2026"
cover: null
links:
  - label: "Parcel"
    url: "https://parcelapp.net/"
  - label: "API docs"
    url: "https://parcelapp.net/help/api-add-delivery.html"
  - label: "GitHub (private)"
    url: "https://github.com/niederme/parcel-gmail-scanner"
---

## 01

- Image: `assets/images/projects/parcel-scanner/hero.jpg`
- Alt: A magnifying glass over a barcode on a letter in an open envelope, tied with red string to a kraft parcel marked with a location pin, on an apricot background.

**New shipments show up in Parcel automatically.**

Every hour, Parcel Scanner checks Gmail for shipping notices and adds new deliveries to [Parcel](https://parcelapp.net/). There’s no need to copy a tracking number or even open the email.

The routine runs in the cloud, so it keeps working while the Mac is asleep.

## 02

- Image: `assets/images/projects/parcel-scanner/parcel-mac.jpg`
- Alt: Parcel for Mac showing a sample Fieldwork Supply delivery, its FedEx tracking history, and a map of the route.

**When will it get here?**

Parcel shows that the Fieldwork Supply order left Edison, New Jersey, at 9:45 a.m. FedEx expects to deliver it tomorrow between 7:30 and 11:30 a.m.

## 03

- Image: `assets/images/projects/parcel-scanner/closing.jpg`
- Alt: The Parcel Scanner app icon, a kraft parcel tied with red string around a sealed envelope, above the name and the line "From Gmail to Parcel, automatically."

**Every store writes its shipping emails differently.**

Some stores put the tracking number in the email. Others tuck it behind a “Track package” button. Claude reads the message, follows the link when needed, and figures out which carrier has the package.

A small Python helper checks the tracking number and adds the delivery to Parcel if it’s new.
