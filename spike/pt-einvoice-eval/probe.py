"""Fixed synthetic invoice XML and PDF attachment checks, not standards validation.

The XML fixtures are intentionally limited/incomplete and are not invoices. No
external resolver, data input option, network service, or production PDF/A output.
"""
from decimal import Decimal
from hashlib import sha256
from io import BytesIO
import json
import re
from lxml import etree
import pymupdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, NameObject

LIMIT = 64 * 1024
PROFILE = "urn:cen.eu:en16931:2017"
NS = {"rsm": "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
      "ram": "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
      "udt": "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"}
XML = f"""<?xml version="1.0" encoding="UTF-8"?>
<!-- SYNTHETIC PARTIAL STRUCTURE: NOT AN INVOICE, NOT FOR ACCOUNTING -->
<rsm:CrossIndustryInvoice xmlns:rsm="{NS['rsm']}" xmlns:ram="{NS['ram']}" xmlns:udt="{NS['udt']}">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>{PROFILE}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>SYNTHETIC-NOT-INVOICE</ram:ID><ram:TypeCode>380</ram:TypeCode></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:Name>Synthetic test item</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>50.00</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">2</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>100.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty><ram:Name>Fictional Seller</ram:Name></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>Fictional Buyer</ram:Name></ram:BuyerTradeParty></ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery/>
    <ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:ApplicableTradeTax><ram:CalculatedAmount>19.00</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode>
        <ram:BasisAmount>100.00</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>100.00</ram:LineTotalAmount><ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="EUR">19.00</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>119.00</ram:GrandTotalAmount><ram:DuePayableAmount>119.00</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>""".encode()

def report(errors):
    return {"observedIssues": sorted(set(errors)), "xmlStandardsValidation": "Not evaluated (official profile XSD/Schematron not run)"}

def inspect_xml(data):
    errors = []
    if len(data) > LIMIT:
        return report(["XML_SIZE_LIMIT"])
    try:
        # Fixed UTF-8 envelope for this probe; no DTDs or entity declarations at all.
        text = data.decode("utf-8", errors="strict")
    except UnicodeError:
        return report(["UNSUPPORTED_ENCODING"])
    if "\x00" in text or re.search(r"<!\s*(DOCTYPE|ENTITY)\b", text, re.I):
        return report(["XML_DTD_ENTITY_FORBIDDEN"])
    parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False,
                             huge_tree=False, recover=False, remove_comments=True)
    try:
        root = etree.fromstring(data, parser)
    except etree.XMLSyntaxError:
        return report(["MALFORMED_XML"])
    if root.getroottree().docinfo.doctype:
        return report(["XML_DTD_ENTITY_FORBIDDEN"])
    pending, count = [(root, 1)], 0
    while pending:
        node, depth = pending.pop()
        count += 1
        if count > 512 or depth > 32:
            return report(["XML_WORK_LIMIT"])
        pending.extend((child, depth + 1) for child in node)
    if root.tag != f"{{{NS['rsm']}}}CrossIndustryInvoice":
        return report(["UNSUPPORTED_XML_ROOT"])

    def one(base, path, code):
        items = base.xpath(path, namespaces=NS)
        if len(items) != 1 or len(items[0]) or not (items[0].text or "").strip():
            errors.append(code)
            return None
        return items[0]
    def scalar(base, path, code):
        element = one(base, path, code)
        return element.text.strip() if element is not None else None
    def number(base, path, code):
        raw = scalar(base, path, code)
        if raw is None:
            return None
        if not re.fullmatch(r"[0-9]{1,9}(\.[0-9]{1,2})?", raw):
            errors.append(code)
            return None
        return Decimal(raw)

    profile = scalar(root, "rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID", "PROFILE_ID_MISSING_OR_AMBIGUOUS")
    if profile != PROFILE:
        errors.append("UNSUPPORTED_PROFILE")
    scalar(root, "rsm:ExchangedDocument/ram:ID", "INVOICE_ID_MISSING_OR_AMBIGUOUS")
    scalar(root, "rsm:ExchangedDocument/ram:TypeCode", "TYPE_CODE_MISSING_OR_AMBIGUOUS")
    scalar(root, "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeAgreement/ram:SellerTradeParty/ram:Name", "SELLER_NAME_MISSING_OR_AMBIGUOUS")
    scalar(root, "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeAgreement/ram:BuyerTradeParty/ram:Name", "BUYER_NAME_MISSING_OR_AMBIGUOUS")
    lines = root.xpath("rsm:SupplyChainTradeTransaction/ram:IncludedSupplyChainTradeLineItem", namespaces=NS)
    settlements = root.xpath("rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement", namespaces=NS)
    # Deliberately one fixed positive EUR line and one VAT breakdown. Other shapes
    # are not 'invalid invoices'; they are outside the test subset.
    if len(lines) != 1 or len(settlements) != 1:
        return report(errors + ["OUTSIDE_SIMPLE_FIXTURE_SUBSET"])
    line, header = lines[0], settlements[0]
    if scalar(header, "ram:InvoiceCurrencyCode", "CURRENCY_MISSING_OR_AMBIGUOUS") != "EUR":
        errors.append("OUTSIDE_SIMPLE_FIXTURE_SUBSET")
    quantity = number(line, "ram:SpecifiedLineTradeDelivery/ram:BilledQuantity", "QUANTITY_INVALID")
    price = number(line, "ram:SpecifiedLineTradeAgreement/ram:NetPriceProductTradePrice/ram:ChargeAmount", "PRICE_INVALID")
    line_total = number(line, "ram:SpecifiedLineTradeSettlement/ram:SpecifiedTradeSettlementLineMonetarySummation/ram:LineTotalAmount", "LINE_TOTAL_INVALID")
    header_sum = "ram:SpecifiedTradeSettlementHeaderMonetarySummation/"
    total = number(header, header_sum + "ram:LineTotalAmount", "HEADER_LINE_TOTAL_INVALID")
    basis = number(header, header_sum + "ram:TaxBasisTotalAmount", "TAX_BASIS_INVALID")
    vat = number(header, header_sum + "ram:TaxTotalAmount", "VAT_TOTAL_INVALID")
    grand = number(header, header_sum + "ram:GrandTotalAmount", "GRAND_TOTAL_INVALID")
    due = number(header, header_sum + "ram:DuePayableAmount", "PAYABLE_INVALID")
    tax_base = number(header, "ram:ApplicableTradeTax/ram:BasisAmount", "VAT_BREAKDOWN_BASIS_INVALID")
    tax_calculated = number(header, "ram:ApplicableTradeTax/ram:CalculatedAmount", "VAT_BREAKDOWN_AMOUNT_INVALID")
    rate = number(header, "ram:ApplicableTradeTax/ram:RateApplicablePercent", "VAT_RATE_INVALID")
    if rate != Decimal("19"):
        errors.append("OUTSIDE_SIMPLE_FIXTURE_SUBSET")
    if None not in (quantity, price, line_total) and quantity * price != line_total:
        errors.append("SIMPLE_LINE_ARITHMETIC_MISMATCH")
    if None not in (line_total, total, basis, tax_base) and not line_total == total == basis == tax_base:
        errors.append("SIMPLE_HEADER_TOTAL_MISMATCH")
    if None not in (basis, rate, vat, tax_calculated) and not basis * rate / 100 == vat == tax_calculated:
        errors.append("SIMPLE_VAT_ARITHMETIC_MISMATCH")
    if None not in (basis, vat, grand, due) and (basis + vat != grand or grand != due):
        errors.append("SIMPLE_GRAND_TOTAL_MISMATCH")
    result = report(errors)
    result["fixtureGrandTotal"] = str(grand) if grand is not None else None
    return result

def make_container(attachments, visible_total="119.00", associated=True):
    """Ordinary synthetic PDF with optional attachment, intentionally NOT PDF/A."""
    with pymupdf.open() as doc:
        page = doc.new_page()
        page.insert_text((48, 48), "SYNTHETIC NON-INVOICE - DO NOT FILE")
        page.insert_text((48, 74), "SYNTHETIC TOTAL EUR " + visible_total)
        visual = doc.tobytes()
    writer = PdfWriter(clone_from=BytesIO(visual))
    specs = []
    for xml in attachments:
        item = writer.add_attachment("factur-x.xml", xml)
        item.associated_file_relationship = NameObject("/Alternative")
        item.subtype = NameObject("/application#2Fxml")
        specs.append(item.pdf_object.indirect_reference)
    if associated and specs:
        writer._root_object[NameObject("/AF")] = ArrayObject(specs)
    buffer = BytesIO()
    writer.write(buffer)
    return buffer.getvalue()

def inspect_container(pdf):
    digest = sha256(pdf).hexdigest()
    reader = PdfReader(BytesIO(pdf), strict=True)
    candidates = [item for item in reader.attachment_list if item.name == "factur-x.xml"]
    result = {"matchingAttachments": len(candidates), "hybridStandardsValidation": "Not evaluated (PDF/A and profile envelope not certified)"}
    errors = []
    if len(candidates) != 1:
        result.update(report(["MISSING_INVOICE_XML" if not candidates else "AMBIGUOUS_INVOICE_XML"]))
        return result
    candidate = candidates[0]
    root = reader.trailer["/Root"]
    associated = root.get("/AF", [])
    ids = [(entry.idnum, entry.generation) for entry in associated]
    ref = candidate.pdf_object.indirect_reference
    if ids.count((ref.idnum, ref.generation)) != 1:
        errors.append("MISSING_OR_AMBIGUOUS_ASSOCIATION")
    # Fixture inputs only. A production extraction must cap decoded bytes BEFORE
    # allocation, including filters/indirect references and malicious structures.
    xml = candidate.content
    result.update(inspect_xml(xml))
    errors.extend(result["observedIssues"])
    # Independent attachment readback and visible fixture marker (not general OCR).
    with pymupdf.open(stream=pdf, filetype="pdf") as doc:
        assert not doc.is_repaired
        assert doc.embfile_names() == ["factur-x.xml"]
        assert doc.embfile_get("factur-x.xml") == xml
        text = doc[0].get_text()
    match = re.search(r"^SYNTHETIC TOTAL EUR ([0-9]+\.[0-9]{2})$", text, re.M)
    if match and result.get("fixtureGrandTotal") is not None and Decimal(match[1]) != Decimal(result["fixtureGrandTotal"]):
        errors.append("SYNTHETIC_VISUAL_TOTAL_MISMATCH")
    result["observedIssues"] = sorted(set(errors))
    result["attachmentBytes"] = len(xml)
    result["independentAttachmentReadback"] = "Exact MuPDF/pypdf byte match"
    assert sha256(pdf).hexdigest() == digest
    return result

def main():
    xmls = {
        "coherentPartial": XML,
        "grandTotalMismatch": XML.replace(b"<ram:GrandTotalAmount>119.00", b"<ram:GrandTotalAmount>120.00"),
        "lineArithmeticMismatch": XML.replace(b"<ram:ChargeAmount>50.00", b"<ram:ChargeAmount>51.00"),
        "duplicateId": XML.replace(b"<ram:ID>SYNTHETIC-NOT-INVOICE</ram:ID>", b"<ram:ID>SYNTHETIC-A</ram:ID><ram:ID>SYNTHETIC-B</ram:ID>"),
        "wrongProfile": XML.replace(PROFILE.encode(), b"urn:synthetic:unsupported"),
        "wrongRoot": XML.replace(b"CrossIndustryInvoice", b"AnotherDocument"),
        "malformed": XML[:-30],
        "dtd": b'<!DOCTYPE test [<!ENTITY x "synthetic">]><test>&x;</test>',
        "overLimit": b" " * (LIMIT + 1),
        "overDepth": b"<x>" * 33 + b"</x>" * 33,
        "badEncoding": b"\xff",
    }
    xml_results = {name: inspect_xml(data) for name, data in xmls.items()}
    expected = {"coherentPartial": [], "grandTotalMismatch": ["SIMPLE_GRAND_TOTAL_MISMATCH"],
                "lineArithmeticMismatch": ["SIMPLE_LINE_ARITHMETIC_MISMATCH"], "duplicateId": ["INVOICE_ID_MISSING_OR_AMBIGUOUS"],
                "wrongProfile": ["UNSUPPORTED_PROFILE"], "wrongRoot": ["UNSUPPORTED_XML_ROOT"], "malformed": ["MALFORMED_XML"],
                "dtd": ["XML_DTD_ENTITY_FORBIDDEN"], "overLimit": ["XML_SIZE_LIMIT"],
                "overDepth": ["XML_WORK_LIMIT"], "badEncoding": ["UNSUPPORTED_ENCODING"]}
    for name, codes in expected.items():
        assert xml_results[name]["observedIssues"] == codes, (name, xml_results[name])
    containers = {
        "onePartialXml": make_container([XML]),
        "visualMismatch": make_container([XML], "120.00"),
        "missingAssociation": make_container([XML], associated=False),
        "duplicateName": make_container([XML, xmls["grandTotalMismatch"]]),
        "visualOnly": make_container([]),
        "badEmbeddedTotals": make_container([xmls["grandTotalMismatch"]], "120.00"),
    }
    results = {name: inspect_container(pdf) for name, pdf in containers.items()}
    expected = {"onePartialXml": [], "visualMismatch": ["SYNTHETIC_VISUAL_TOTAL_MISMATCH"],
                "missingAssociation": ["MISSING_OR_AMBIGUOUS_ASSOCIATION"], "duplicateName": ["AMBIGUOUS_INVOICE_XML"],
                "visualOnly": ["MISSING_INVOICE_XML"], "badEmbeddedTotals": ["SIMPLE_GRAND_TOTAL_MISMATCH"]}
    for name, codes in expected.items():
        assert results[name]["observedIssues"] == codes, (name, results[name])
    assert all(r["xmlStandardsValidation"].startswith("Not evaluated") for r in results.values())
    print(json.dumps({"syntheticOnly": True, "xmlCases": xml_results, "containerCases": results,
                      "warning": "Partial arithmetic and metadata observations only. Neither official profile schema/business rules nor PDF/A conformance evaluated."}, indent=2))

if __name__ == "__main__":
    main()
