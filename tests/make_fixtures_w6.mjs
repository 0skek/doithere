// Wave 6 fixture: a two-page fillable form (pdf-lib, from this repo's node_modules).
// Run from the repo root: node tests/make_fixtures_w6.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const form = doc.getForm();
const p1 = doc.addPage([595, 842]);
const p2 = doc.addPage([595, 842]);
p1.drawText('Application form', { x: 50, y: 790, size: 20, font });

const name = form.createTextField('applicant.full_name');
name.addToPage(p1, { x: 50, y: 720, width: 300, height: 24 });
const address = form.createTextField('postalAddress');
address.enableMultiline();
address.addToPage(p1, { x: 50, y: 620, width: 300, height: 80 });
const pin = form.createTextField('pin_code');
pin.setMaxLength(6);
pin.addToPage(p1, { x: 50, y: 580, width: 100, height: 24 });
const state = form.createDropdown('state');
state.addOptions(['Karnataka', 'Kerala', 'Maharashtra']);
state.addToPage(p1, { x: 50, y: 540, width: 160, height: 24 });

const gender = form.createRadioGroup('gender');
gender.addOptionToPage('Female', p2, { x: 50, y: 760, width: 16, height: 16 });
gender.addOptionToPage('Male', p2, { x: 120, y: 760, width: 16, height: 16 });
const agree = form.createCheckBox('agree_terms');
agree.addToPage(p2, { x: 50, y: 720, width: 16, height: 16 });

mkdirSync(new URL('./fixtures/', import.meta.url), { recursive: true });
writeFileSync(new URL('./fixtures/form2.pdf', import.meta.url), await doc.save());
console.log('wave 6 fixtures written');
