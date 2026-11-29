CREATE OR REPLACE FUNCTION public.org_household_search(p_actor uuid, p_org uuid, p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.org_require_manager(p_actor,p_org);
  IF NOT EXISTS(SELECT FROM public.organizations WHERE id=p_org AND type='COOPERATIVE') THEN
    RAISE EXCEPTION 'Chỉ hợp tác xã được tìm hộ thành viên' USING ERRCODE='42501';
  END IF;
  IF length(trim(coalesce(p_query,''))) NOT BETWEEN 2 AND 100 THEN
    RAISE EXCEPTION 'Nhập tên hoặc mã hộ từ 2 đến 100 ký tự' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('households',coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.name,h.id)
    FROM (SELECT o.id,o.name,o.address FROM public.organizations o
      WHERE o.status AND o.type='FARMER_HOUSEHOLD'
        AND (o.id::text=lower(trim(p_query)) OR position(lower(trim(p_query)) in lower(o.name))>0)
        AND NOT EXISTS (SELECT FROM public.cooperative_households r
          WHERE r.household_id=o.id AND r.ended_at IS NULL)
      ORDER BY name,id LIMIT 30) h),'[]'::jsonb));
END $$;
