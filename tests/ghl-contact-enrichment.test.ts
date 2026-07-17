import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyEmail,
  extractSocialLinks,
  parseContactFromPayload,
  scoreEnrichment,
} from '../src/automations/ghl-contact-enrichment';

describe('ghl-contact-enrichment helpers', () => {
  it('classifies business, role, personal, and disposable email addresses', () => {
    assert.equal(classifyEmail('jane@acmehvac.com').emailType, 'business');
    assert.equal(classifyEmail('info@acmehvac.com').emailType, 'role');
    assert.equal(classifyEmail('jane@gmail.com').emailType, 'personal');
    assert.equal(classifyEmail('jane@mailinator.com').emailType, 'disposable');
  });

  it('extracts social links from website html', () => {
    const links = extractSocialLinks(
      `<a href="https://www.facebook.com/acmehvac">Facebook</a>
       <a href="/contact">Contact</a>
       <a href="https://www.instagram.com/acmehvac/">Instagram</a>
       <a href="https://linkedin.com/company/acme-hvac">LinkedIn</a>`,
      'https://acmehvac.com/',
    );

    assert.deepEqual(Object.keys(links).sort(), ['facebook', 'instagram', 'linkedin']);
    assert.equal(links.facebook?.[0], 'https://www.facebook.com/acmehvac');
  });

  it('parses common GHL webhook contact payload shapes', () => {
    assert.deepEqual(
      parseContactFromPayload({
        contact: {
          id: 'abc123',
          email: 'Jane@Example.com',
          firstName: 'Jane',
        },
      }),
      {
        id: 'abc123',
        email: 'Jane@Example.com',
        firstName: 'Jane',
      },
    );

    assert.deepEqual(
      parseContactFromPayload({
        contactId: 'abc123',
        contactEmail: 'jane@example.com',
        contactPhone: '555-123-4567',
        company_name: 'Example Co',
      }),
      {
        id: 'abc123',
        email: 'jane@example.com',
        phone: '555-123-4567',
        companyName: 'Example Co',
      },
    );
  });

  it('scores verified business domains and website/social matches as high quality', () => {
    const result = scoreEnrichment({
      domain: {
        email: 'jane@acmehvac.com',
        domain: 'acmehvac.com',
        localPart: 'jane',
        emailType: 'business',
        hasDns: true,
        hasMx: true,
        dnsErrors: [],
      },
      website: {
        exists: true,
        finalUrl: 'https://acmehvac.com/',
        phones: ['(555) 123-4567'],
        emails: ['info@acmehvac.com'],
        socialLinks: {
          facebook: ['https://facebook.com/acmehvac'],
          instagram: ['https://instagram.com/acmehvac'],
        },
        pagesChecked: ['https://acmehvac.com/'],
      },
      contactPhone: '5551234567',
    });

    assert.equal(result.leadQuality, 'high');
    assert.ok(result.confidenceScore >= 75);
    assert.ok(result.recommendedTags.includes('website_found'));
    assert.ok(result.recommendedTags.includes('phone_matches_website'));
  });
});
