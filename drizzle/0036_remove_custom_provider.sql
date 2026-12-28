UPDATE provider_config SET kind = 'resend', updated_at = unixepoch() WHERE kind = 'custom';
