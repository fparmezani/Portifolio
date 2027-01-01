-- Estrutura do banco de produção no Neon (esquemas public e auth), sem dados.
-- Serve para criar um banco vazio: psql -v ON_ERROR_STOP=1 -f schema.sql
-- Não executar na produção. O esquema neon_auth é criado e gerenciado pelo Neon Auth.
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12 (48557119)
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: auth; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA auth;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: uid(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.user_id', true),'')::uuid $$;


--
-- Name: adicionar_creditos_compra(uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.adicionar_creditos_compra(p_user_id uuid, p_quantidade integer, p_stripe_session_id text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  saldo integer;
begin
  if p_user_id is null or p_quantidade is null or p_quantidade <= 0 then
    raise exception 'invalid_args';
  end if;
  if p_stripe_session_id is null or length(trim(p_stripe_session_id)) = 0 then
    raise exception 'invalid_stripe_session';
  end if;

  if exists (
    select 1 from public.credit_ledger where stripe_session_id = p_stripe_session_id
  ) then
    select credits into saldo from public.profiles where id = p_user_id;
    return coalesce(saldo, 0);
  end if;

  perform set_config('credits.bypass', 'on', true);

  update public.profiles
  set credits = credits + p_quantidade
  where id = p_user_id
  returning credits into saldo;

  if not found then
    raise exception 'profile_not_found';
  end if;

  insert into public.credit_ledger (user_id, delta, reason, ferramenta, stripe_session_id)
  values (p_user_id, p_quantidade, 'compra_stripe', null, p_stripe_session_id);

  return saldo;
end;
$$;


--
-- Name: consumir_credito(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.consumir_credito(p_ferramenta text, p_quantidade integer DEFAULT 1) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  uid uuid := auth.uid();
  saldo integer;
begin
  if uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_quantidade is null or p_quantidade < 1 or p_quantidade > 10 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  perform set_config('credits.bypass', 'on', true);

  update public.profiles
  set credits = credits - p_quantidade
  where id = uid and credits >= p_quantidade
  returning credits into saldo;

  if not found then
    raise exception 'insufficient_credits' using errcode = 'P0001';
  end if;

  insert into public.credit_ledger (user_id, delta, reason, ferramenta)
  values (uid, -p_quantidade, 'uso', p_ferramenta);

  return saldo;
end;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  ofertas boolean := coalesce((meta->>'aceite_ofertas')::boolean, false);
  termos boolean := coalesce((meta->>'aceite_termos')::boolean, false);
begin
  insert into public.profiles (id, email, nome, avatar_url, provedor, origem,
                               aceite_termos_em, aceite_ofertas, aceite_ofertas_em)
  values (
    new.id,
    new.email,
    coalesce(meta->>'nome', meta->>'full_name', meta->>'name'),
    meta->>'avatar_url',
    coalesce(new.raw_app_meta_data->>'provider', 'email'),
    meta->>'origem',
    case when termos then now() end,
    ofertas,
    case when ofertas then now() end
  );
  return new;
end;
$$;


--
-- Name: profiles_lock_credits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profiles_lock_credits() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.credits is distinct from old.credits
     and coalesce(current_setting('credits.bypass', true), '') <> 'on' then
    new.credits := old.credits;
  end if;
  return new;
end;
$$;


--
-- Name: profiles_signup_credits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profiles_signup_credits() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  new.credits := 10;
  return new;
end;
$$;


--
-- Name: profiles_signup_credits_ledger(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profiles_signup_credits_ledger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.credit_ledger (user_id, delta, reason, ferramenta)
  values (new.id, 10, 'bonus_cadastro', null);
  return new;
end;
$$;


--
-- Name: reembolsar_credito(uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reembolsar_credito(p_user_id uuid, p_ferramenta text, p_quantidade integer DEFAULT 1) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  saldo integer;
begin
  if p_user_id is null then
    raise exception 'missing_user' using errcode = '22023';
  end if;
  if p_quantidade is null or p_quantidade < 1 or p_quantidade > 10 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  perform set_config('credits.bypass', 'on', true);

  update public.profiles
  set credits = credits + p_quantidade
  where id = p_user_id
  returning credits into saldo;

  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  insert into public.credit_ledger (user_id, delta, reason, ferramenta)
  values (p_user_id, p_quantidade, 'reembolso', p_ferramenta);

  return saldo;
end;
$$;


--
-- Name: registrar_aceite(boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.registrar_aceite(ofertas boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if auth.uid() is null then
    raise exception 'não autenticado';
  end if;
  update public.profiles
     set aceite_termos_em = coalesce(aceite_termos_em, now()),
         aceite_ofertas = ofertas,
         aceite_ofertas_em = case when ofertas then now() else null end,
         updated_at = now()
   where id = auth.uid();
end;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: profile_identity; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.profile_identity (
    profile_id uuid NOT NULL,
    google_subject text,
    neon_id uuid,
    legacy_optout_hash text,
    optout uuid DEFAULT gen_random_uuid() NOT NULL,
    CONSTRAINT profile_identity_check CHECK (((google_subject IS NOT NULL) OR (neon_id IS NOT NULL)))
);


--
-- Name: users; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.users (
    id uuid NOT NULL
);


--
-- Name: credit_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credit_ledger (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    delta integer NOT NULL,
    reason text NOT NULL,
    ferramenta text,
    stripe_session_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE credit_ledger; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.credit_ledger IS 'Movimentações de créditos (+ cadastro/compra/reembolso, - uso).';


--
-- Name: credit_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.credit_ledger ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.credit_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    email text NOT NULL,
    nome text,
    avatar_url text,
    provedor text,
    origem text,
    aceite_termos_em timestamp with time zone,
    aceite_ofertas boolean DEFAULT false NOT NULL,
    aceite_ofertas_em timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    whatsapp text,
    credits integer DEFAULT 0 NOT NULL
);


--
-- Name: COLUMN profiles.whatsapp; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.whatsapp IS 'WhatsApp em dígitos com DDI 55 (ex.: 5511999999999). Coletado no cadastro dos kits.';


--
-- Name: COLUMN profiles.credits; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.credits IS 'Saldo de créditos das ferramentas. 10 no cadastro (único); compras via Stripe.';


--
-- Name: simulador_vistas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.simulador_vistas (
    user_id uuid DEFAULT auth.uid() NOT NULL,
    pergunta_id text NOT NULL,
    visto_em timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: uso_ferramentas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.uso_ferramentas (
    id bigint NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    ferramenta text NOT NULL,
    evento text NOT NULL,
    detalhes jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT uso_ferramentas_ferramenta_check CHECK ((ferramenta = ANY (ARRAY['simulador'::text, 'raio-x'::text, 'kit-reel-tecnico'::text])))
);


--
-- Name: uso_ferramentas_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.uso_ferramentas ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.uso_ferramentas_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: profile_identity profile_identity_google_subject_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.profile_identity
    ADD CONSTRAINT profile_identity_google_subject_key UNIQUE (google_subject);


--
-- Name: profile_identity profile_identity_neon_id_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.profile_identity
    ADD CONSTRAINT profile_identity_neon_id_key UNIQUE (neon_id);


--
-- Name: profile_identity profile_identity_optout_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.profile_identity
    ADD CONSTRAINT profile_identity_optout_key UNIQUE (optout);


--
-- Name: profile_identity profile_identity_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.profile_identity
    ADD CONSTRAINT profile_identity_pkey PRIMARY KEY (profile_id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: credit_ledger credit_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_pkey PRIMARY KEY (id);


--
-- Name: credit_ledger credit_ledger_stripe_session_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_stripe_session_unique UNIQUE (stripe_session_id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: simulador_vistas simulador_vistas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.simulador_vistas
    ADD CONSTRAINT simulador_vistas_pkey PRIMARY KEY (user_id, pergunta_id);


--
-- Name: uso_ferramentas uso_ferramentas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.uso_ferramentas
    ADD CONSTRAINT uso_ferramentas_pkey PRIMARY KEY (id);


--
-- Name: credit_ledger_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credit_ledger_user_id_idx ON public.credit_ledger USING btree (user_id);


--
-- Name: uso_ferramentas_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX uso_ferramentas_user_id_idx ON public.uso_ferramentas USING btree (user_id);


--
-- Name: profiles profiles_lock_credits_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_lock_credits_trg BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profiles_lock_credits();


--
-- Name: profiles profiles_signup_credits_ledger_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_signup_credits_ledger_trg AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profiles_signup_credits_ledger();


--
-- Name: profiles profiles_signup_credits_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_signup_credits_trg BEFORE INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profiles_signup_credits();


--
-- Name: profile_identity profile_identity_profile_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.profile_identity
    ADD CONSTRAINT profile_identity_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: credit_ledger credit_ledger_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: simulador_vistas simulador_vistas_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.simulador_vistas
    ADD CONSTRAINT simulador_vistas_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: uso_ferramentas uso_ferramentas_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.uso_ferramentas
    ADD CONSTRAINT uso_ferramentas_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: credit_ledger; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.credit_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: credit_ledger credit_ledger_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY credit_ledger_select_own ON public.credit_ledger FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: profiles perfil: ler o proprio; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "perfil: ler o proprio" ON public.profiles FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = id));


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: simulador_vistas; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.simulador_vistas ENABLE ROW LEVEL SECURITY;

--
-- Name: uso_ferramentas uso: inserir o proprio; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "uso: inserir o proprio" ON public.uso_ferramentas FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));


--
-- Name: uso_ferramentas uso: ler o proprio; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "uso: ler o proprio" ON public.uso_ferramentas FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));


--
-- Name: uso_ferramentas; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.uso_ferramentas ENABLE ROW LEVEL SECURITY;

--
-- Name: simulador_vistas vistas: apagar as proprias; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "vistas: apagar as proprias" ON public.simulador_vistas FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));


--
-- Name: simulador_vistas vistas: inserir as proprias; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "vistas: inserir as proprias" ON public.simulador_vistas FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));


--
-- Name: simulador_vistas vistas: ler as proprias; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "vistas: ler as proprias" ON public.simulador_vistas FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));


--
-- PostgreSQL database dump complete
--


