---
visual-agent-map: true
---

# Synthetic hidden hypothesis map

SYNTHETIC fixture: not an authentic VAM 1.x sample. DATA-04 stays unverified.

```agent-map
{
  "version": 1,
  "id": "11111111-2222-4333-8444-555555555555",
  "title": "Synthetic hidden hypothesis map",
  "nodes": [
    { "id": "root", "path": "Notes/Root.md", "parentId": null, "x": 0, "y": 0, "collapsed": false, "aimKind": "topic" },
    { "id": "h1", "path": "Notes/Hypothesis one.md", "parentId": "root", "x": 200, "y": 0, "collapsed": false, "aimKind": "hypothesis", "hidden": true, "aimConfidence": 0.4, "x-ext": { "keep": [1, 2, 3] } },
    { "id": "h1-child", "path": "Notes/Evidence.md", "parentId": "h1", "x": 400, "y": 0, "collapsed": false },
    { "id": "h2", "path": "Notes/Hypothesis two.md", "parentId": "root", "x": 200, "y": 120, "collapsed": false, "aimKind": "hypothesis", "aimHidden": true },
    { "id": "t1", "path": "Notes/Visible topic.md", "parentId": "root", "x": 200, "y": 240, "collapsed": false }
  ],
  "viewport": { "x": 40, "y": 40, "zoom": 1 },
  "aimSettings": { "showHypotheses": false }
}
```
