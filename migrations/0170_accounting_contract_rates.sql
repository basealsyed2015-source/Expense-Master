-- The finance officer's and collaborator's rates are kept with the contract, like the other two.
ALTER TABLE acc_contract_shares ADD COLUMN officer_pct REAL;
ALTER TABLE acc_contract_shares ADD COLUMN collab_pct REAL;

UPDATE acc_contract_shares SET
  officer_pct = CASE WHEN officer_id IS NOT NULL
    THEN (SELECT s.officer_pct FROM acc_settings s WHERE s.tenant_id = acc_contract_shares.tenant_id) END,
  collab_pct = CASE WHEN collab_id IS NOT NULL
    THEN (SELECT s.collab_pct FROM acc_settings s WHERE s.tenant_id = acc_contract_shares.tenant_id) END;
