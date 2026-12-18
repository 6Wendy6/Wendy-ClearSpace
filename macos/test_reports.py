import datetime as dt
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import engine as e
import reports as r

DAY=dt.date(2026,12,17)
def point(at,free,values=None,method='APFS'):
    p=dict(at=at,free=free,total=1000,method=method)
    if values is not None:p.update(sizes=values,issues=[],roots=['~/a'])
    return p

class Reports(unittest.TestCase):
    def test_calendar(self):
        p=[point('2026-12-17 00:00:02',510,{'logs|~/a/old':100}),
           point('2026-12-17 12:00:02',310),point('2026-12-18 00:00:00',430,{'cache|~/a/new':175}),
           point('2026-12-18 08:00:01',777,{'cache|~/a/new':1})]
        q=r.day_report(DAY,p,[],None,'now')
        self.assertTrue(q['full'])
        self.assertEqual((q['added'],q['reduced'],q['change'],q['gap']),(175,100,-80,5))
        self.assertEqual(q['up'][0]['path'],'~/a/new')
        self.assertEqual(len(q['graph']),3)
    def test_permissions(self):
        a=point('2026-12-17 03:17:00',100,{'logs|~/a/app':90,'logs|~/a/b':1})
        b=point('2026-12-17 23:55:00',220,{'logs|~/a/b':8})
        b['issues']=['~/a/app']
        q=r.day_report(DAY,[a,b],[],None,'now')
        self.assertFalse(q['full'])
        self.assertEqual(q['reduced'],0)
        self.assertEqual(q['added'],7)
        b['method']='statvfs'
        q=r.day_report(DAY,[a,b],[],None,'now')
        self.assertIsNone(q['change'])
        self.assertFalse(q['up'])
    def test_first_report(self):
        rows=[dict(at='2026-12-17 10:00:00',after=100,count=0,auto=True),
              dict(at='2026-12-17 11:00:00',after=200,count=1,auto=False,details=[['旧日志','/a',1]]),
              dict(at='2026-12-18 08:00:00',after=400,count=3,auto=True)]
        q=r.day_report(DAY,[],rows,dict(issues=[],born={'vm|~/.colima':23}),'now')
        self.assertTrue(q['legacy'])
        self.assertFalse(q['full'])
        self.assertEqual(q['change'],100)
        self.assertEqual(q['events'][1]['kinds'],{'旧日志':1})
        self.assertEqual(q['created'][0]['action'],'保留')
        self.assertFalse(q['up'])
        self.assertIsNone(r.day_report(DAY,[],[],None,'now')['change'])
    def test_collection(self):
        with tempfile.TemporaryDirectory(dir=Path.cwd()/'.tmp') as tmp:
            h=Path(tmp)
            cache=h/'app/node_modules'
            cache.mkdir(parents=True)
            f=cache/'file'
            f.write_bytes(os.urandom(4096))
            os.link(f,cache/'another')
            (cache/'link').symlink_to(h)
            with patch.multiple(e,HOME=h,DATA=h/'records'):
                v=r.inventory(e,dt.date.today(),{h:'project',h/'app':'project'})
                self.assertEqual(v['sizes'],{'deps|~/app/node_modules':f.stat().st_blocks*512})
                self.assertTrue(f.exists())
                e.DATA.mkdir()
                r.write(e,{'points':[]})
                self.assertEqual(e.read_settings(r.STORE,None),{'points':[]})
    def test_report_schedule(self):
        state={}
        self.assertIn({'Hour':9,'Minute':0},r.TIMES)
        for t in ('2026-12-18 08:00:00','2026-12-18 09:00:00','2026-12-18 09:15:00','2027-01-20 11:00:00'):
            with patch.object(e,'disk',lambda:point(t,109)),patch.object(e,'history',return_value=[]),patch.object(e,'cleanup',side_effect=AssertionError()),patch.object(r,'inventory',return_value=dict(sizes={},born={},issues=[],roots=[])):
                result=r.update(e,state,dt.datetime.fromisoformat(t))
                if '08:00' in t:self.assertEqual(state['reports'][0]['day'],'2026-12-16')
                if '09:00' in t:self.assertEqual(state['reports'][0]['day'],'2026-12-17')
                if '09:15' in t:self.assertFalse(result)
        self.assertEqual(len(state['reports']),30)
        self.assertEqual(state['reports'][0]['day'],'2027-01-19')
    def test_scanner(self):
        report=dict(up=[r.describe('cache|~/a',75)],created=[r.describe('vm|~/.colima',100)])
        with patch.object(e,'scan',return_value=({'id':('go',e.HOME/'a',None,[(e.HOME/'a/b/f',os.stat(__file__))])},[])):
            r.annotate(e,report)
        self.assertEqual(report['up'][0]['eligible'],os.stat(__file__).st_blocks*512)
        self.assertNotIn('eligible',report['created'][0])

if __name__=='__main__':unittest.main()
