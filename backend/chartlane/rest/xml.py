# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Pure conversion between REST JSON-shaped payloads and XML envelopes."""

from typing import Any, Dict, List, Tuple

from lxml import etree


_API_NS = "http://tableau.com/api"
_XSI_NS = "http://www.w3.org/2001/XMLSchema-instance"
_SCHEMA_LOCATION = (
    "http://tableau.com/api "
    "https://help.tableau.com/samples/en-us/rest_api/ts-api_3_22.xsd"
)


def _qname(name: str) -> str:
    if not isinstance(name, str) or not name:
        raise ValueError("XML element names must be non-empty strings")
    return "{%s}%s" % (_API_NS, name)


def _scalar_text(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        return str(value)
    raise TypeError("Unsupported XML scalar value: %s" % type(value).__name__)


def _append_value(
    parent: etree._Element,
    name: str,
    value: Any,
    path: Tuple[str, ...],
) -> None:
    """Append a dictionary/list value, repeating ``name`` for list items."""
    if value is None:
        return
    if isinstance(value, list):
        for item in value:
            _append_value(parent, name, item, path)
        return

    element = etree.SubElement(parent, _qname(name))
    if isinstance(value, dict):
        _fill_dict(element, value, path + (name,))
    else:
        element.text = _scalar_text(value)


def _fill_dict(
    element: etree._Element,
    values: Dict[str, Any],
    path: Tuple[str, ...],
) -> None:
    for name, value in values.items():
        if value is None:
            continue
        if not isinstance(name, str):
            raise TypeError("XML element and attribute names must be strings")

        # The error envelope uses text elements rather than attributes for its
        # human-readable fields. The code remains an attribute.
        if path == ("error",) and name in ("summary", "detail"):
            child = etree.SubElement(element, _qname(name))
            child.text = _scalar_text(value)
            continue

        # serverInfo is the other exception to the scalar-as-attribute rule.
        if path == ("serverInfo",) and name == "restApiVersion":
            child = etree.SubElement(element, _qname(name))
            child.text = _scalar_text(value)
            continue
        if path == ("serverInfo", "productVersion") and name == "value":
            element.text = _scalar_text(value)
            continue

        if isinstance(value, (dict, list)):
            _append_value(element, name, value, path)
        else:
            element.set(name, _scalar_text(value))


def to_tsresponse(payload: dict) -> str:
    """Serialize a JSON-shaped response payload as a ``tsResponse`` envelope."""
    if not isinstance(payload, dict):
        raise TypeError("payload must be a dict")

    root = etree.Element(
        _qname("tsResponse"),
        nsmap={None: _API_NS, "xsi": _XSI_NS},
    )
    root.set(_qname_xsi("schemaLocation"), _SCHEMA_LOCATION)

    for name, value in payload.items():
        _append_value(root, name, value, ())

    return etree.tostring(root, encoding="unicode")


def _qname_xsi(name: str) -> str:
    return "{%s}%s" % (_XSI_NS, name)


def _local_name(name: str) -> str:
    return etree.QName(name).localname


def _merge_child(target: Dict[str, Any], name: str, value: Any) -> None:
    if name not in target:
        target[name] = value
        return

    current = target[name]
    if isinstance(current, list):
        current.append(value)
    else:
        target[name] = [current, value]


def _child_elements(element: etree._Element) -> List[etree._Element]:
    children: List[etree._Element] = []
    for child in element:
        # Comments and processing instructions are removed by the parser. Any
        # remaining non-element node is an unresolved entity reference.
        if not isinstance(child.tag, str):
            raise ValueError("Entity references are not allowed in XML requests")
        children.append(child)
    return children


def _element_value(element: etree._Element) -> Any:
    attributes = {
        _local_name(name): value for name, value in element.attrib.items()
    }
    children = _child_elements(element)

    if not attributes and not children:
        return element.text if element.text is not None else ""

    result: Dict[str, Any] = dict(attributes)
    for child in children:
        _merge_child(result, _local_name(child.tag), _element_value(child))
    return result


def from_tsrequest(text: str) -> dict:
    """Convert a ``tsRequest`` document into a JSON-shaped dictionary.

    DTDs and custom entities are rejected. Standard XML character escaping,
    such as ``&amp;`` and numeric character references, remains supported.
    Parse failures raise ``lxml.etree.XMLSyntaxError``; forbidden XML features
    raise ``ValueError``. The route layer maps both to a 400 ``400000`` error.
    """
    if not isinstance(text, str):
        raise TypeError("XML request text must be a string")

    parser = etree.XMLParser(
        resolve_entities=False,
        no_network=True,
        load_dtd=False,
        dtd_validation=False,
        recover=False,
        huge_tree=False,
        remove_comments=True,
        remove_pis=True,
        collect_ids=False,
    )
    root = etree.fromstring(text.encode("utf-8"), parser=parser)

    if root.getroottree().docinfo.doctype:
        raise ValueError("DTDs and entity declarations are not allowed in XML requests")

    result: Dict[str, Any] = {}
    for child in _child_elements(root):
        _merge_child(result, _local_name(child.tag), _element_value(child))
    return result
