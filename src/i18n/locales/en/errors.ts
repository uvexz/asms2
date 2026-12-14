export const errors = {
  generic: 'Something went wrong. Please try again later.',
  internal: 'Internal server error. Please try again later.',
  unauthorized: 'You are not signed in or your session has expired.',
  forbidden: 'You do not have permission to perform this action.',
  validation_failed: 'The information provided is invalid.',
  not_found: 'The requested resource was not found.',
  conflict: 'This operation conflicts with the current state.',
  mailbox_limit_reached: 'You have reached the mailbox limit for your plan.',
  address_taken: 'This address is already taken.',
  quota_exceeded: 'Quota exceeded. Please try again later.',
  rate_limited: 'Too many requests. Please slow down and try again.',
  provider_error: 'The email provider returned an error.',
  provider_retryable:
    'The email provider is temporarily unavailable. Please retry.',
  send_uncertain:
    'The send result is uncertain. Verify with the provider before resending.',
  not_implemented: 'This feature is not supported yet.',
}

export type ErrorsResource = typeof errors
