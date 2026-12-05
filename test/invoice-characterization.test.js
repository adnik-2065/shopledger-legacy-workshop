'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../lib/pricing');
const invoice = require('../lib/invoice');
const reports = require('../lib/reports');

// These fixtures stand alone: no test reads or writes data/db.json.
function itemsAt(price) {
  return [
    { id: 1, sku: 'RICE', name: 'Rice', hsn: '1006', price, qty: 1 },
    { id: 2, sku: 'TEA', name: 'Tea', hsn: '0902', price, qty: 1 }
  ];
}

function billedOrder(items, coupon = '') {
  const billed = pricing.computeTotals(items, coupon);
  return {
    id: 42,
    date: '01/01/2022',
    customer: 'Fixture Customer',
    paymentMode: 'cash',
    status: 'completed',
    items,
    coupon,
    subtotal: billed.subtotal,
    discount: billed.discount,
    tax: billed.tax,
    total: billed.total
  };
}

test('An 18% item without a coupon has matching billed and invoice figures', () => {
  const order = billedOrder([itemsAt(100)[1]]);
  const printed = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    { subtotal: order.subtotal, discount: order.discount, tax: order.tax, total: order.total },
    { subtotal: 100, discount: 0, tax: 18, total: 118 }
  );
  assert.deepEqual(
    { subtotal: printed.subtotal, discount: printed.discount, tax: printed.tax, total: printed.total },
    { subtotal: 100, discount: 0, tax: 18, total: 118 }
  );
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('Invoice uses the billed HSN GST rates for mixed-rate items', () => {
  const order = billedOrder(itemsAt(100));
  const printed = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    { subtotal: order.subtotal, discount: order.discount, tax: order.tax, total: order.total },
    { subtotal: 200, discount: 0, tax: 23, total: 223 }
  );
  assert.deepEqual(
    pricing.computeTotals(order.items, '').lines.map(line => [line.hsn, line.gstPercent, line.tax]),
    [['1006', 5, 5], ['0902', 18, 18]]
  );
  assert.deepEqual(
    { tax: printed.tax, cgst: printed.cgst, sgst: printed.sgst, total: printed.total },
    { tax: 23, cgst: 11.5, sgst: 11.5, total: 223 }
  );
  assert.deepEqual(
    printed.rows.map(row => [row.hsn, row.gstPercent, row.lineTax]),
    [['1006', 5, 5], ['0902', 18, 18]]
  );
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('Invoice shares the billed pre-tax SAVE10 discount and cap', () => {
  const order = billedOrder(itemsAt(1000), 'SAVE10');
  const billed = pricing.computeTotals(order.items, order.coupon);
  const printed = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    { discount: billed.discount, tax: billed.tax, cgst: billed.cgst, sgst: billed.sgst, total: billed.total },
    { discount: 150, tax: 212.75, cgst: 106.38, sgst: 106.37, total: 2062.75 }
  );
  assert.deepEqual(billed.lines.map(line => [line.discount, line.tax]), [[75, 46.25], [75, 166.5]]);
  assert.deepEqual(
    { discount: printed.discount, tax: printed.tax, cgst: printed.cgst, sgst: printed.sgst, total: printed.total },
    { discount: 150, tax: 212.75, cgst: 106.38, sgst: 106.37, total: 2062.75 }
  );
});

test('Reconciliation flags a stored total that differs from the recalculated invoice', () => {
  const order = billedOrder(itemsAt(100));
  order.total = 236; // Deliberate in-memory stored-total drift; GST stays at 23.
  const reconciliation = reports.getGstReconciliation({ orders: [order] });

  assert.equal(reconciliation.totalChecked, 1);
  assert.equal(reconciliation.mismatchCount, 1);
  assert.equal(reconciliation.totalDelta, 13);
  assert.deepEqual(
    { ledgerTax: reconciliation.rows[0].ledgerTax, invoiceTax: reconciliation.rows[0].invoiceTax,
      ledgerTotal: reconciliation.rows[0].ledgerTotal, invoiceTotal: reconciliation.rows[0].invoiceTotal,
      delta: reconciliation.rows[0].delta, matched: reconciliation.rows[0].matched },
    { ledgerTax: 23, invoiceTax: 23, ledgerTotal: 236, invoiceTotal: 223, delta: -13, matched: false }
  );
});

test('Invoice GST and total match the billed HSN-rated order', () => {
  const order = billedOrder([
    { id: 1, sku: 'RICE', name: 'Rice', hsn: '1006', price: 640, qty: 1 }
  ]);
  const billed = pricing.computeTotals(order.items, order.coupon);
  const printed = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    { discount: printed.discount, tax: printed.tax, cgst: printed.cgst,
      sgst: printed.sgst, total: printed.total },
    { discount: billed.discount, tax: billed.tax, cgst: billed.cgst,
      sgst: billed.sgst, total: order.total }
  );
  assert.deepEqual(
    printed.rows.map(row => [row.hsn, row.gstPercent, row.lineTax]),
    [['1006', 5, 32]]
  );
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});
