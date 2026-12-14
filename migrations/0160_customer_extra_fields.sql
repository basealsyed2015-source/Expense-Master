-- Optional ad (follow-up) fields with no dedicated customer column; carried over when an ad is converted.
ALTER TABLE customers ADD COLUMN extra_fields_json TEXT;
