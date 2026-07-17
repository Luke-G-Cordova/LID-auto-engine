import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSafeFieldUpdates,
  isBlankCrmValue,
  parseZoomTranscriptText,
} from '../src/automations/zoom-ghl-meeting-followup';

describe('zoom-ghl-meeting-followup helpers', () => {
  it('treats only missing or empty CRM values as blank', () => {
    assert.equal(isBlankCrmValue(undefined), true);
    assert.equal(isBlankCrmValue(null), true);
    assert.equal(isBlankCrmValue(''), true);
    assert.equal(isBlankCrmValue('   '), true);
    assert.equal(isBlankCrmValue([]), true);

    assert.equal(isBlankCrmValue('Luke'), false);
    assert.equal(isBlankCrmValue(0), false);
    assert.equal(isBlankCrmValue(false), false);
    assert.equal(isBlankCrmValue(['existing']), false);
    assert.equal(isBlankCrmValue({ value: '' }), false);
  });

  it('parses Zoom VTT transcripts into readable text without cue numbers or timestamp lines', () => {
    const transcript = `WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nAlice: We need a new CRM integration.\n\n2\n00:00:04.000 --> 00:00:06.000\nBob: Budget is $5,000 this quarter.\n`;

    assert.equal(
      parseZoomTranscriptText(transcript),
      'Alice: We need a new CRM integration.\nBob: Budget is $5,000 this quarter.',
    );
  });

  it('only builds updates for allowlisted blank fields with high confidence', () => {
    const updates = buildSafeFieldUpdates({
      currentContact: {
        email: 'existing@example.com',
        phone: '',
        customFields: [
          { id: 'industry_field', value: '' },
          { id: 'budget_field', value: 'Already known' },
        ],
      },
      fillableFields: [
        { key: 'phone', label: 'Phone', kind: 'standard', ghlField: 'phone' },
        {
          key: 'industry',
          label: 'Industry',
          kind: 'custom',
          customFieldId: 'industry_field',
        },
        {
          key: 'budget',
          label: 'Budget',
          kind: 'custom',
          customFieldId: 'budget_field',
        },
      ],
      proposedUpdates: [
        {
          fieldKey: 'phone',
          value: '555-123-4567',
          confidence: 'high',
          evidence: 'He gave his phone number.',
        },
        {
          fieldKey: 'industry',
          value: 'Hospitality',
          confidence: 'high',
          evidence: 'They run a brewery.',
        },
        {
          fieldKey: 'budget',
          value: '$5,000',
          confidence: 'high',
          evidence: 'Budget is $5,000.',
        },
        {
          fieldKey: 'email',
          value: 'new@example.com',
          confidence: 'high',
          evidence: 'Not allowlisted.',
        },
        {
          fieldKey: 'phone',
          value: '555-999-0000',
          confidence: 'medium',
          evidence: 'Low confidence duplicate.',
        },
      ],
    });

    assert.deepEqual(updates.standardFields, { phone: '555-123-4567' });
    assert.deepEqual(updates.customFields, [
      { id: 'industry_field', field_value: 'Hospitality' },
    ]);
    assert.deepEqual(updates.skipped.map((item) => item.reason), [
      'not_blank',
      'not_allowlisted',
      'not_high_confidence',
    ]);
  });
});
