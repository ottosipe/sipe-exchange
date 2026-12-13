'use strict';
// Explicit one-time operation. The state row lock serializes this with signup
// and every trading API; the grant marker makes retries safe.
module.exports=String.raw`
DO $grant$
DECLARE
 s jsonb;
 grant_key constant text := 'baby-shower-2026-12-13';
 amount constant numeric := 500;
 participants integer;
 extra numeric;
 burned numeric;
 previous double precision;
 expected double precision;
 next_depth double precision;
 factor double precision;
 last_trade text;
 field text;
 inventory jsonb;
 recipients jsonb;
BEGIN
 SELECT data INTO STRICT s FROM babymarket_state WHERE id=1 FOR UPDATE;
 IF s->'creditGrants' ? grant_key THEN RETURN; END IF;
 IF jsonb_typeof(s->'users') IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Invalid market users';
 END IF;
 SELECT count(*), jsonb_agg(key ORDER BY key) INTO participants, recipients FROM jsonb_each(s->'users');
 IF participants=0 THEN RAISE EXCEPTION 'No players to credit'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_each(s->'users') WHERE jsonb_typeof(value->'cash') IS DISTINCT FROM 'number' OR (value->>'cash')::numeric<0) THEN
  RAISE EXCEPTION 'Invalid player balance';
 END IF;
 extra := COALESCE((s->>'additionalIssuedSP')::numeric,0);
 burned := COALESCE((s->>'burnedSP')::numeric,0);
 IF extra<0 OR burned<0 OR participants*1000+extra-burned<0 THEN
  RAISE EXCEPTION 'Invalid supply adjustments';
 END IF;
 previous := (s->>'pricingLiquidity')::double precision;
 expected := sqrt(1000*greatest(1000,participants*1000+extra-burned)::double precision);
 IF previous IS NULL OR abs(previous-expected)>1e-6 THEN
  RAISE EXCEPTION 'Market liquidity must be synchronized before the grant';
 END IF;
 next_depth := sqrt(1000*greatest(1000,participants*1000+extra-burned+participants*amount)::double precision);
 factor := next_depth/previous;
 FOREACH field IN ARRAY ARRAY['sexQ','dateQ','weightQ'] LOOP
  IF jsonb_typeof(s->field) IS DISTINCT FROM 'array' OR jsonb_array_length(s->field)=0 THEN
   RAISE EXCEPTION 'Invalid inventory %', field;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(s->field) WHERE jsonb_typeof(value) IS DISTINCT FROM 'number') THEN
   RAISE EXCEPTION 'Invalid inventory values %', field;
  END IF;
  SELECT jsonb_agg(to_jsonb(value::double precision*factor) ORDER BY ord)
   INTO inventory FROM jsonb_array_elements_text(s->field) WITH ORDINALITY AS q(value,ord);
  s := jsonb_set(s,ARRAY[field],inventory);
 END LOOP;
 s := jsonb_set(s,'{users}',(SELECT jsonb_object_agg(key,jsonb_set(value,'{cash}',to_jsonb((value->>'cash')::numeric+amount))) FROM jsonb_each(s->'users')));
 s := jsonb_set(s,'{additionalIssuedSP}',to_jsonb(extra+participants*amount));
 SELECT COALESCE(MAX(id),0)::text INTO last_trade FROM babymarket_trades;
 s := jsonb_set(s,'{liquidityRebases}',COALESCE(s->'liquidityRebases','[]'::jsonb)||jsonb_build_array(jsonb_build_object('afterTradeId',last_trade,'factor',factor,'liquidity',next_depth)));
 s := jsonb_set(s,'{pricingLiquidity}',to_jsonb(next_depth));
 s := jsonb_set(s,'{creditGrants}',COALESCE(s->'creditGrants','{}'::jsonb)||jsonb_build_object(grant_key,jsonb_build_object('amountPerUser',amount,'recipientCount',participants,'totalSP',participants*amount,'userIds',recipients,'appliedAt',clock_timestamp())));
 UPDATE babymarket_state SET data=s WHERE id=1;
END
$grant$;
`;
