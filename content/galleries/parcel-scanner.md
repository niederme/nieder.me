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

An hourly scan of Gmail finds shipping notices and adds new deliveries to [Parcel](https://parcelapp.net/). There’s no need to forward emails or copy tracking numbers by hand.

## 02

- Image: `assets/images/projects/parcel-scanner/parcel-mac.jpg`
- Alt: Parcel for Mac showing a sample Fieldwork Supply delivery, its FedEx tracking history, and a map of the route.

**When will it get here?**

The Fieldwork Supply order is already on the map in Parcel. It left Edison, New Jersey, at 9:45 a.m. and is due tomorrow between 7:30 and 11:30 a.m.

## 03

- Image: `assets/images/projects/parcel-scanner/delivery-bell.jpg`
- Alt: A red cotton thread ties a brass bell to a miniature cardboard delivery truck on apricot paper.

**From “Track package” to “Out for delivery”**

When a shipping email only offers a “Track package” button, Claude follows the link to find the carrier and tracking number.

A Python script checks the number and adds the shipment through Parcel’s API if it’s new. Parcel sends the delivery alerts.

## 04

- Image: `assets/images/projects/parcel-scanner/closing.jpg`
- Alt: The Parcel Scanner app icon, a kraft parcel tied with red string around a sealed envelope, above the name and the line "From Gmail to Parcel, automatically."

**One less thing to keep track of.**

Parcel Scanner runs in the cloud, even while the Mac is asleep. A delivery update from Parcel can be the first sign that an order has shipped.
