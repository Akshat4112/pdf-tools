"""Independent fixed synthetic measurement readback; receives only in-memory test buffers."""
import base64
import csv
import io
import json
import math
import sys
import pymupdf as pdf

payload = json.load(sys.stdin)
assert set(payload) == {'pdf', 'scale', 'json', 'csv'}
assert len(payload['pdf']) < 160_000
assert payload['scale'] in (1, 2.5)
assert len(payload['json']) < 3000 and len(payload['csv']) < 2000
summary = json.loads(payload['json'])
assert set(summary) == {'schema','scope','units','entries'}
assert summary['schema'] == 1 and summary['scope'] == 'fixed-synthetic'
assert summary['units'] == {'distance':'m','area':'m²','perimeter':'m','count':'items'}
assert len(summary['entries']) == 2
columns = ['page','knownLengthM','referenceViewportUnits','metresPerViewportUnit','distanceM','areaM2','perimeterM','count']
reader = csv.DictReader(io.StringIO(payload['csv']))
assert reader.fieldnames == columns
csv_rows = list(reader)
assert len(csv_rows) == 2

def near(a,b):
    return math.isclose(a,b,rel_tol=0,abs_tol=1e-8)

def only(drawings,stroke=None,fill=None):
    matched = [d for d in drawings if d.get('color')==stroke and d.get('fill')==fill]
    assert len(matched)==1
    return matched[0]

def line_length(path):
    assert len(path['items'])==1 and path['items'][0][0]=='l'
    return abs(path['items'][0][1] - path['items'][0][2])

def rectangle_bounds(path):
    # MuPDF versions may normalize the project's closed axis-aligned line
    # path as a rectangle primitive instead; validate the same exact geometry.
    r=path['rect']
    items=path['items']
    if len(items)==1 and items[0][0]=='re':
        assert items[0][1]==r
    else:
        assert len(items)==4 and all(e[0]=='l' for e in items)
        assert all(items[j][2]==items[(j+1)%4][1] for j in range(4))
        assert all((a.x==b.x)!=(a.y==b.y) for _,a,b in items)
        assert set(tuple(e[1]) for e in items)=={(r.x0,r.y0),(r.x1,r.y0),(r.x1,r.y1),(r.x0,r.y1)}
    return r


with pdf.open(stream=base64.b64decode(payload['pdf']),filetype='pdf') as doc:
    assert len(doc)==2
    for i, page in enumerate(doc):
        assert page.rotation == (90,270)[i]
        assert (page.cropbox.width,page.cropbox.height) == ((250,230),(300,220))[i]
        assert tuple(page.rect)[2:] == ((230,250),(220,300))[i]
        drawings=page.get_drawings()
        reference=only(drawings,stroke=(1.0,0.0,0.0))
        rectangle=only(drawings,stroke=(0.0,0.0,1.0))
        diagonal=only(drawings,stroke=(0.0,1.0,0.0))
        markers=[d for d in drawings if d.get('fill')==(0.0,0.0,0.0) and d.get('color') is None]
        assert len(drawings)==3+len(markers) and len(markers)==(3,4)[i]
        marker_boxes=[rectangle_bounds(d) for d in markers]
        assert all(near(r.width,8) and near(r.height,8) for r in marker_boxes)
        assert len(set(tuple(r) for r in marker_boxes))==len(markers)
        crop_left,crop_top=((20,240),(15,250))[i]
        convert=lambda pt:(pt[0]-crop_left,crop_top-pt[1])
        marker_centres=(((190,90),(210,110),(190,140)),((210,100),(240,100),(210,140),(240,140)))[i]
        assert {(r.x0+r.width/2,r.y0+r.height/2) for r in marker_boxes}=={convert(pt) for pt in marker_centres}
        bounds=rectangle_bounds(rectangle)
        corner_a,corner_b=(((60,85),(140,145)),((50,95),(170,185)))[i]
        a,b=convert(corner_a),convert(corner_b)
        assert tuple(bounds)==(a[0],b[1],b[0],a[1])
        assert {tuple(diagonal['items'][0][1]),tuple(diagonal['items'][0][2])}=={a,b}
        reference_a,reference_b=(((40,35),(140,35)),((35,50),(135,50)))[i]
        assert {tuple(reference['items'][0][1]),tuple(reference['items'][0][2])}=={convert(reference_a),convert(reference_b)}
        width,height=bounds.width,bounds.height
        assert (width,height)==((80,60),(120,90))[i]
        cal_pts=line_length(reference)
        assert near(cal_pts,100)
        known=(5,2)[i]
        per_pt=known/cal_pts
        expected={
            'page':i+1,'knownLengthM':known,'referenceViewportUnits':cal_pts*payload['scale'],
            'metresPerViewportUnit':per_pt/payload['scale'],'distanceM':line_length(diagonal)*per_pt,
            'areaM2':width*height*per_pt**2,'perimeterM':2*(width+height)*per_pt,'count':len(markers)
        }
        assert near(expected['distanceM'],math.hypot(width,height)*per_pt)
        assert near(expected['distanceM'],(5,3)[i])
        assert near(expected['areaM2'],(12,4.32)[i])
        assert near(expected['perimeterM'],(14,8.4)[i])
        entry=summary['entries'][i]
        assert set(entry)==set(columns)
        for key,value in expected.items():
            assert isinstance(entry[key],(int,float)) and near(entry[key],value),(key,entry[key],value)
            assert near(float(csv_rows[i][key]),value),(key,csv_rows[i][key],value)
print(json.dumps(dict(reader='PyMuPDF',pages=2,calibrations=2,distances=2,areas=2,perimeters=2,manualCounts=[3,4],exports=['json','csv'])))
