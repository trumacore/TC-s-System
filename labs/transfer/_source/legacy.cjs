'use strict';
// Frozen synthetic example from c49d0ce. Keep its original field order and issued invoice.
module.exports = {
  "company": {
    "id": "sample_issuer",
    "name": "見本シール",
    "reg": "T0000000000000",
    "seal": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
  },
  "clients": [
    {
      "id": "sample_client",
      "label": "見本建設",
      "formal": "見本建設株式会社",
      "salute": "御中",
      "rate": "18000"
    }
  ],
  "ledger": [
    {
      "draftId": "example",
      "number": "DEMO-1",
      "issued": "2026-12-02",
      "due": "2027-01-31",
      "to": "見本建設株式会社 御中",
      "toAddress": "",
      "basis": "out",
      "rounding": "floor",
      "issuer": {
        "name": "見本シール",
        "brand": "",
        "zip": "",
        "address": "",
        "contact": "",
        "bank": "",
        "reg": "T0000000000000",
        "seal": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
      },
      "schema": "fortress.issued.v1",
      "lines": [
        {
          "id": "day_1:labor",
          "date": "2026-12-01",
          "name": "応援人工",
          "unit": "人工",
          "qty": "1",
          "price": "18000",
          "rate": "10",
          "category": "normal",
          "sourceId": "day_1",
          "sourceRevision": 1,
          "sourceType": "worklog",
          "amount": "18000"
        }
      ],
      "groups": [
        {
          "rate": "10",
          "base": "18000",
          "tax": "1800"
        }
      ],
      "subtotal": "18000",
      "tax": "1800",
      "total": "19800"
    }
  ],
  "entries": [
    {
      "schema": "fortress.worklog.entry.v1",
      "id": "day_1",
      "revision": 1,
      "clientId": "sample_client",
      "kind": "supportLabor",
      "status": "confirmed",
      "workDate": "2026-12-01",
      "quantity": "1",
      "unitRateYen": "18000",
      "expenses": [],
      "closed": true,
      "invoiceNo": "DEMO-1"
    },
    {
      "schema": "fortress.worklog.entry.v1",
      "id": "day_2",
      "revision": 1,
      "clientId": "sample_client",
      "kind": "supportLabor",
      "status": "confirmed",
      "workDate": "2026-12-15",
      "quantity": "0.5",
      "unitRateYen": "18000",
      "expenses": []
    }
  ]
};
