import { describe, expect, it } from 'vitest'
import { consultationLabel, validateInquiryInput } from './website-inquiries.service'

describe('website-inquiries.service helpers', () => {
  it('formats consultation types into readable labels', () => {
    expect(consultationLabel('lemon_law_review')).toBe('Lemon Law Review')
    expect(consultationLabel('other_consultation')).toBe('Other Consultation')
  })

  it('validates inquiry form parameters cleanly', () => {
    expect(
      validateInquiryInput({
        firstName: '',
        lastName: 'Rivera',
        consultationType: 'lemon_law_review',
        message: 'Transmission slipped twice.',
      }),
    ).toBe('First name is required')

    expect(
      validateInquiryInput({
        firstName: 'Jordan',
        lastName: 'Rivera',
        email: 'bad-email',
        consultationType: 'lemon_law_review',
        message: 'Transmission slipped twice.',
      }),
    ).toBe('Enter a valid email address')

    expect(
      validateInquiryInput({
        firstName: 'Jordan',
        lastName: 'Rivera',
        phone: '555-0100',
        email: 'jordan@example.com',
        consultationType: 'other_consultation',
        message: 'Looking for consultation.',
      }),
    ).toBeNull()
  })
})
