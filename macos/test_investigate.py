"""Small offline fixtures for the Python and dialog tests."""
import datetime as dt
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import engine as e
import investigate as inv
import reports

GB=10**9
HOME_CACHE='~/Library/Caches/go-build'
OTHER='~/Downloads'
BASE=dt.datetime(2026,12,14)
END=dt.datetime(2026,12,20,23,59,59)

def point(t,n,g=0,downloads=0):
    return dict(at=inv.stamp(t),free=n*GB,total=250*GB,method='APFS',roots=['~/Library/Caches',OTHER,'~/Desktop'],
                sizes={'go|'+HOME_CACHE:g*GB,'downloads|'+OTHER:downloads*GB,'project|~/Desktop/Demo':4*GB},
                issues=[])

def fixture(mode):
    free=100
    cache=0
    down=6
    data=dict(points=[],reports=[])
    for i,loss in enumerate((1,1,6,0,2,1,1)):
        start=BASE+dt.timedelta(days=i)
        first=point(start,free,cache,down)
        free-=loss
        cache+=(1,1,5,0,2,1,1)[i]
        down-=1 if i==2 else 0
        last=point(min(start+inv.DAY,END),free,cache,down)
        last['sizes']['project|~/Desktop/Demo']+=(2*GB if i==2 else 0)
        if i==2:
            first['sizes']['project|~/Desktop/Demo']=2*GB
            last['sizes']['project|~/Desktop/Demo']=4*GB
        elif i<2:
            first['sizes']['project|~/Desktop/Demo']=last['sizes']['project|~/Desktop/Demo']=2*GB
        report=reports.day_report(start.date(),[first,last],[],None,inv.stamp(END))
        if mode=='full' or (mode=='four' and i in (0,2,3,4)):data['reports'].append(report)
        if mode=='full' and i>=4:data['points'].extend((first,last))
    return data,{k:last[k] for k in ('at','free','method','total')}

def invoke(mode,op,arg):
    if op not in ('investigate','investigateScan'):raise AssertionError('Only diagnostic calls allowed')
    state,live=fixture(mode)
    with tempfile.TemporaryDirectory(dir=Path.cwd()/'.tmp') as tmp:
        home=Path(tmp)
        file=home/'Library/Caches/go-build/aa'/('a'*64+'-d')
        file.parent.mkdir(parents=True)
        file.write_text('tiny test cache')
        other=home/'Library/Logs/Claude/main.log'
        other.parent.mkdir(parents=True)
        other.write_text('other')
        with patch.multiple(e,HOME=home,LIB=home/'Library',DATA=home/'DATA',ROOTS=[],opened=set,busy_rules=set,
                            bind_paths=set,history=list,disk=lambda:live,
                            cleanup=unittest.mock.Mock(side_effect=AssertionError('cleanup')),
                            unlink_checked=unittest.mock.Mock(side_effect=AssertionError('unlink'))), \
             patch.object(e,'read_settings',lambda k,default:state if k=='reports.json' else default), \
             patch.object(e.time,'time',return_value=file.stat().st_mtime+864000), \
             patch.object(sys,'argv',['engine.py',op,json.dumps(arg)]):
            res=e.main()
            e.cleanup.assert_not_called()
            e.unlink_checked.assert_not_called()
            assert file.exists() and other.exists() and not e.DATA.exists()
            return res

class Investigation(unittest.TestCase):
    def test_full(self):
        r=invoke('full','investigate',['week'])
        self.assertTrue(r['complete'])
        self.assertEqual((r['loss'],r['growth'],r['shrink'],r['gap']),(12*GB,13*GB,GB,0))
        self.assertEqual(r['up'][0]['amount'],11*GB)
        self.assertEqual(r['checks'][0]['day'],'2026-12-16')
        self.assertEqual(len(r['checks']),2)
    def test_only_four(self):
        r=invoke('four','investigate',['week'])
        self.assertFalse(r['complete'])
        self.assertEqual(sum('loss' in d for d in r['days']),4)
        self.assertEqual(r['loss'],9*GB)
    def test_only_current(self):
        r=invoke('empty','investigate',['week'])
        self.assertIsNone(r['loss'])
        self.assertEqual(r['up'],[])
    def test_scoped(self):
        r=invoke('full','investigateScan',[HOME_CACHE,'~/.colima','~/Downloads'])
        self.assertEqual([g['key'] for g in r['groups']],['go'])
        self.assertFalse(invoke('full','investigateScan',['~/.colima','~/../etc'])['groups'])
    def test_rolling(self):
        r=invoke('full','investigate',['seven'])
        self.assertEqual(r['start'],'2026-12-13 23:59:59')
        self.assertFalse(r['complete'])
    def test_gap(self):
        state,live=fixture('full')
        state['reports'][1]['period']=[]
        r=inv.investigate(e,'week',live,state)
        self.assertIsNone(r['gap'])
    def test_overlap(self):
        state,live=fixture('four')
        d=state['reports'][0]
        d.pop('exclusive')
        d['up'].append(dict(d['up'][0],path=HOME_CACHE+'/aa'))
        r=inv.investigate(e,'week',live,state)
        self.assertFalse(any(x['path'].endswith('/aa') for x in r['up']))
    def test_method(self):
        state,live=fixture('four')
        live['method']='statvfs'
        self.assertIsNone(inv.investigate(e,'week',live,state)['loss'])

if __name__=='__main__':
    if len(sys.argv)==4:print(json.dumps(invoke(sys.argv[1],sys.argv[2],json.loads(sys.argv[3]))))
    else:unittest.main()
