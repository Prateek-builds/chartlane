# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Fake identity providers for the SSO tests: a SAML IdP that signs assertions and an OIDC provider on a local HTTP server."""
import base64
import datetime as dt
import hashlib
import json
import re
import threading
import urllib.parse
import uuid
import zlib
from http.server import BaseHTTPRequestHandler, HTTPServer

from authlib.jose import JsonWebKey, jwt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from onelogin.saml2.utils import OneLogin_Saml2_Utils as U


def make_key_and_cert(cn="fake-idp"):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(dt.datetime(2020, 1, 1)).not_valid_after(dt.datetime(2040, 1, 1)).sign(key, hashes.SHA256()))
    key_pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    return key_pem, cert.public_bytes(serialization.Encoding.PEM).decode()


def iso(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


class FakeSamlIdP:
    ENTITY = "https://idp.example.org/saml"
    SSO = "https://idp.example.org/sso"

    def __init__(self):
        self.key, self.cert = make_key_and_cert("idp")
        self.other_key, self.other_cert = make_key_and_cert("attacker")

    @staticmethod
    def _b64cert(pem):
        return "".join(l for l in pem.splitlines() if "CERTIFICATE" not in l)

    def metadata_xml(self):
        return ('<?xml version="1.0"?><md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="%s">'
                '<md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol" WantAuthnRequestsSigned="false">'
                '<md:KeyDescriptor use="signing"><ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:X509Data><ds:X509Certificate>%s</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>'
                '<md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>'
                '<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="%s"/>'
                '</md:IDPSSODescriptor></md:EntityDescriptor>') % (self.ENTITY, self._b64cert(self.cert), self.SSO)

    @staticmethod
    def request_id(location):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(location).query)
        xml = zlib.decompress(base64.b64decode(q["SAMLRequest"][0]), -15).decode()
        return re.search(r'ID="([^"]+)"', xml).group(1), q.get("RelayState", [""])[0], xml

    def response(self, acs, sp_entity, in_response_to, name_id="ann@example.org", attrs=None, sign="assertion", expires_in=300,
                 audience=None, key=None, cert=None, assertion_id=None, issuer=None, destination=None):
        now = dt.datetime.utcnow()
        attrs = attrs if attrs is not None else {"displayName": ["Ann Archer"], "mail": ["ann@example.org"], "groups": ["finance", "analysts"]}
        aid = assertion_id or "_a" + uuid.uuid4().hex
        attr_xml = "".join('<saml:Attribute Name="%s">%s</saml:Attribute>' % (n, "".join("<saml:AttributeValue>%s</saml:AttributeValue>" % v for v in vals)) for n, vals in attrs.items())
        irt = ' InResponseTo="%s"' % in_response_to if in_response_to else ""
        assertion = ('<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:xs="http://www.w3.org/2001/XMLSchema" ID="%s" Version="2.0" IssueInstant="%s">'
                     '<saml:Issuer>%s</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">%s</saml:NameID>'
                     '<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="%s" Recipient="%s"%s/></saml:SubjectConfirmation></saml:Subject>'
                     '<saml:Conditions NotBefore="%s" NotOnOrAfter="%s"><saml:AudienceRestriction><saml:Audience>%s</saml:Audience></saml:AudienceRestriction></saml:Conditions>'
                     '<saml:AuthnStatement AuthnInstant="%s" SessionIndex="_s1"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>'
                     '<saml:AttributeStatement>%s</saml:AttributeStatement></saml:Assertion>') % (
            aid, iso(now), issuer or self.ENTITY, name_id, iso(now + dt.timedelta(seconds=expires_in)), acs, irt,
            iso(now - dt.timedelta(seconds=5)), iso(now + dt.timedelta(seconds=expires_in)), audience or sp_entity, iso(now), attr_xml)
        k, c = key or self.key, cert or self.cert
        if sign == "assertion":
            assertion = U.add_sign(assertion, k, c).decode()
        response = ('<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_r%s" Version="2.0" IssueInstant="%s" Destination="%s"%s>'
                    '<saml:Issuer>%s</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>%s</samlp:Response>') % (
            uuid.uuid4().hex, iso(now), destination or acs, irt, issuer or self.ENTITY, assertion)
        if sign == "response":
            response = U.add_sign(response, k, c).decode()
        return base64.b64encode(response.encode()).decode()


class FakeOidcIdP:
    """A local OpenID Connect provider (discovery, jwks, token endpoint with PKCE) on an ephemeral port."""

    CLIENT_ID, CLIENT_SECRET = "chartlane-client", "s3cret-client-secret"

    def __init__(self, port=0):
        self.key_pem, _ = make_key_and_cert("oidc")
        self.jwk = JsonWebKey.import_key(self.key_pem, {"kty": "RSA", "kid": "k1", "use": "sig", "alg": "RS256"})
        self.other_pem, _ = make_key_and_cert("attacker")
        self.codes, self.log = {}, []
        self.overrides = {}
        self.browser_claims = {}
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _json(self, obj, status=200):
                body = json.dumps(obj).encode()
                self.send_response(status); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

            def do_GET(self):
                if self.path.startswith("/authorize"):
                    # browser leg for the e2e spec: the user "logs in" at once and is sent back with a code
                    cb = outer.approve(self.path, outer.browser_claims)
                    target = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).items()}["redirect_uri"]
                    self.send_response(302); self.send_header("Location", target + "?" + urllib.parse.urlencode(cb)); self.send_header("Content-Length", "0"); self.end_headers()
                    return
                if self.path.endswith("/.well-known/openid-configuration"):
                    return self._json({"issuer": outer.issuer, "authorization_endpoint": outer.issuer + "/authorize", "token_endpoint": outer.issuer + "/token",
                                       "jwks_uri": outer.issuer + "/jwks", "response_types_supported": ["code"], "subject_types_supported": ["public"],
                                       "id_token_signing_alg_values_supported": ["RS256"], "code_challenge_methods_supported": ["S256"]})
                if self.path.endswith("/jwks"):
                    return self._json({"keys": [outer.jwk.as_dict(is_private=False)]})
                self._json({"error": "not_found"}, 404)

            def do_POST(self):
                form = urllib.parse.parse_qs(self.rfile.read(int(self.headers.get("Content-Length", 0))).decode())
                f = {k: v[0] for k, v in form.items()}
                auth = self.headers.get("Authorization", "")
                if auth.startswith("Basic "):
                    cid, _, sec = base64.b64decode(auth[6:]).decode().partition(":")
                    f.setdefault("client_id", urllib.parse.unquote(cid)); f.setdefault("client_secret", urllib.parse.unquote(sec))
                outer.log.append(f)
                entry = outer.codes.pop(f.get("code"), None)
                if entry is None:
                    return self._json({"error": "invalid_grant"}, 400)
                if f.get("client_id") != outer.CLIENT_ID or f.get("client_secret") != outer.CLIENT_SECRET:
                    return self._json({"error": "invalid_client"}, 401)
                challenge = base64.urlsafe_b64encode(hashlib.sha256(f.get("code_verifier", "").encode()).digest()).rstrip(b"=").decode()
                if challenge != entry["challenge"] or f.get("redirect_uri") != entry["redirect_uri"]:
                    return self._json({"error": "invalid_grant", "error_description": "PKCE or redirect_uri mismatch"}, 400)
                self._json({"access_token": "at", "token_type": "Bearer", "expires_in": 300, "id_token": outer.id_token(entry)})

        self.server = HTTPServer(("127.0.0.1", port), H)
        self.issuer = "http://127.0.0.1:%d" % self.server.server_port
        self.discovery = self.issuer + "/.well-known/openid-configuration"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def approve(self, authorize_url, claims=None):
        """The user logged in at the IdP: returns the callback query (code + state) for the Location the app sent us to."""
        q = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(authorize_url).query).items()}
        code = "code-" + uuid.uuid4().hex
        base = {"sub": "user-1", "preferred_username": "ann", "name": "Ann Archer", "email": "ann@example.org", "groups": ["finance", "analysts"]}
        base.update(claims or {})
        self.codes[code] = {"challenge": q.get("code_challenge", ""), "redirect_uri": q["redirect_uri"], "nonce": q.get("nonce"), "claims": base, "client_id": q["client_id"]}
        return {"code": code, "state": q["state"]}

    def id_token(self, entry):
        now = int(dt.datetime.utcnow().timestamp())
        payload = {"iss": self.overrides.get("iss", self.issuer), "aud": self.overrides.get("aud", entry["client_id"]), "iat": now, "exp": now + self.overrides.get("exp_in", 300),
                   "nonce": self.overrides.get("nonce", entry["nonce"])}
        payload.update(entry["claims"])
        key = JsonWebKey.import_key(self.other_pem, {"kty": "RSA", "kid": "k1"}) if self.overrides.get("wrong_key") else self.jwk
        return jwt.encode({"alg": "RS256", "kid": "k1"}, payload, key).decode()


if __name__ == "__main__":  # python -m tests.server.sso_fakes PORT '{"preferred_username": "ann", ...}'  -> a fake OIDC provider for the browser spec
    import sys
    import time
    idp = FakeOidcIdP(int(sys.argv[1]))
    idp.browser_claims = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    print("fake oidc idp on", idp.issuer, flush=True)
    while True:
        time.sleep(3600)
