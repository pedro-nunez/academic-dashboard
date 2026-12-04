---
cssclasses:
  - academic-dashboard
task_source: "Tasks.md"
---

# Dashboard

> [!academic-panel]
>
> ## Research Projects
>
> ```academic-panel-add
> project
> ```
>
> > [!academic-projects]
> >
> > - [[Research/Project A/Project A|Project A]]
> > - [[Research/Project B/Project B|Project B]]
> > - [[Research/Project C/Project C|Project C]]
> > - [[Research/Project D/Project D|Project D]]

> [!academic-panel]
>
> ## Tasks
>
> ```academic-panel-add
> task
> ```
>
> > [!academic-board]
> >
> > > [!academic-now]+ Now
> > >
> > > ```tasks
> > > not done
> > > filter by function task.file.path === query.file.property('task_source')
> > > filter by function app.plugins.plugins['academic-dashboard'].categoryFor(task) === 'now'
> > > group by function app.plugins.plugins['academic-dashboard'].groupKey(task, query.file.property('task_source'))
> > > sort by priority
> > > sort by due
> > > hide tree
> > > hide toolbar
> > > hide created date
> > > hide done date
> > > hide task count
> > > hide backlink
> > > hide edit button
> > > ```
> >
> > > [!academic-soon]+ Soon
> > >
> > > ```tasks
> > > not done
> > > filter by function task.file.path === query.file.property('task_source')
> > > filter by function app.plugins.plugins['academic-dashboard'].categoryFor(task) === 'soon'
> > > group by function app.plugins.plugins['academic-dashboard'].groupKey(task, query.file.property('task_source'))
> > > sort by priority
> > > sort by due
> > > hide tree
> > > hide toolbar
> > > hide created date
> > > hide done date
> > > hide task count
> > > hide backlink
> > > hide edit button
> > > ```
> >
> > > [!academic-later]- Later
> > >
> > > ```tasks
> > > not done
> > > filter by function task.file.path === query.file.property('task_source')
> > > filter by function app.plugins.plugins['academic-dashboard'].categoryFor(task) === 'later'
> > > group by function app.plugins.plugins['academic-dashboard'].groupKey(task, query.file.property('task_source'))
> > > sort by priority
> > > sort by due
> > > hide tree
> > > hide toolbar
> > > hide created date
> > > hide done date
> > > hide task count
> > > hide backlink
> > > hide edit button
> > > ```
> >
> > > [!academic-uncategorized]+ Uncategorized
> > >
> > > ```tasks
> > > not done
> > > filter by function task.file.path === query.file.property('task_source')
> > > filter by function app.plugins.plugins['academic-dashboard'].categoryFor(task) === 'uncategorized'
> > > group by function app.plugins.plugins['academic-dashboard'].groupKey(task, query.file.property('task_source'))
> > > sort by priority
> > > sort by due
> > > hide tree
> > > hide toolbar
> > > hide created date
> > > hide done date
> > > hide task count
> > > hide backlink
> > > hide edit button
> > > ```

^tasks

> [!academic-panel]
>
> ## Reading list
>
> ```academic-panel-add
> paper
> ```
>
> > [!academic-reading]
> >
> > ```tasks
> > not done
> > filter by function task.file.path === 'Papers.md'
> > sort by function task.lineNumber
> > hide tree
> > hide toolbar
> > hide created date
> > hide done date
> > hide task count
> > hide backlink
> > hide edit button
> > ```

^reading-list
