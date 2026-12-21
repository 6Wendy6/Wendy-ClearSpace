import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import engine as e
import monitor as m

GB=10**9

def sample(i,n,go=0,wps=None,**other):
    p=dict(at=str(dt.datetime(2026,12,21,16,20)+dt.timedelta(seconds=i)),method='APFS',
           total=245*GB,free=int(n*GB),sizes=dict(go=int(go*GB),wps=wps))
    return dict(p,**other)

class Monitor(unittest.TestCase):
    def test_rolling(self):
        state=m.update({},sample(0,80))
        for i in range(1,11):state=m.update(state,sample(i*60,80-i*.05,i*.05))
        self.assertEqual(len(state['events']),1)
        row=state['events'][0]
        self.assertEqual(row['loss'],500_000_000)
        self.assertEqual(row['missing'],['wps'])
        self.assertEqual(row['changes'][0]['change'],500_000_000)
        for i in range(11,26):state=m.update(state,sample(i*60,79.50))
        self.assertEqual(len(state['events']),1)
        state=m.update(state,sample(1560,78.8))
        self.assertEqual(len(state['events']),2)

    def test_incomparable(self):
        for b in [sample(660,76),sample(60,75,method='statvfs'),sample(60,72,total=128*GB),sample(-60,79)]:
            self.assertFalse(m.update(m.update({},sample(0,80)),b)['events'])

    def test_growth_and_offsets(self):
        s=m.update({},sample(0,80,.8,0))
        s=m.update(s,sample(60,77,.2,3*GB))
        s=m.update(s,sample(120,76,.2,4*GB))
        s=m.update(s,sample(180,81,.2,0))
        self.assertEqual(len(s['events']),1)
        self.assertEqual([v['change'] for v in s['events'][0]['changes']],[4*GB,-600_000_000])
        self.assertEqual(s['events'][0]['loss'],4*GB)

    def test_writers(self):
        def record(t,n):
            return ('2026-12-21 16:'+t+' CoalitionUsage {\n    cid = 12;\n'
                    '    "guessed_bundle_identifier" = "com.kingsoft.wpsoffice.mac";\n'
                    '    "logical_deferred_writes" = '+str(n)+';\n}\n')
        a,b=record('29:52',GB),record('39:52',4*GB)
        args=('2026-12-21 16:30:00','2026-12-21 16:31:00')
        self.assertEqual(m.writers(a+b,*args)[0]['written'],3*GB)
        for bad in [b,a,a+record('39:52',2),a+record('30:01',4*GB)]:
            self.assertEqual(m.writers(bad,*args),[])

    def test_live_fixture(self):
        with tempfile.TemporaryDirectory(dir='.tmp') as tmp:
            h=Path(tmp).resolve()
            with patch.multiple(e,HOME=h,LIB=h/'Library',DATA=h/'records',ROOTS=[],opened=lambda:set(),
                                busy_rules=set,cleanup=unittest.mock.Mock(side_effect=AssertionError),
                                disk=unittest.mock.Mock(side_effect=[sample(0,81),sample(60,80),sample(120,80),sample(780,80)])):
                paths=m.roots(e)
                paths['wps'].mkdir(parents=True)
                protected=paths['wps']/'hold.zip'
                protected.write_text('keep')
                with patch.object(m,'measure',side_effect=lambda e,p: None if p==paths['wps'] else 0):
                    self.assertEqual(m.tick(e)['watch']['events'],[])
                def sizes(e,p):return 700_000_000 if p==paths['go'] else None
                with patch.object(m,'measure',side_effect=sizes),patch.object(m,'investigate',return_value=[]) as check:
                    d=m.tick(e)
                    self.assertEqual(d['recentLoss'],GB)
                    self.assertEqual(d['watch']['events'][0]['eligible'],0)
                    self.assertIn('wps',d['watch']['events'][0]['missing'])
                    m.tick(e)
                    self.assertNotIn('recentLoss',m.tick(e))
                    check.assert_called_once()
                self.assertEqual(protected.read_text(),'keep')
                self.assertEqual(len(json.loads((e.DATA/m.STORE).read_text())['events']),1)
                e.cleanup.assert_not_called()

if __name__=='__main__':unittest.main()
