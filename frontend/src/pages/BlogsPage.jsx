import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { Calendar, User, ArrowRight, Search } from 'lucide-react';
import { Input } from '../components/ui/input';
import { format } from 'date-fns';
import fetchClient from '@/utils/fetchClient';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import { BlogSuccessStories } from '../components/BlogSuccessStories';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const DEFAULT_BLOGS = [
  {
    id: 'icse-code66-guide',
    title: 'ICSE Robotics & AI Code 66: Complete Guide for Classes 9 & 10',
    slug: 'icse-robotics-ai-code-66-classes-9-10-guide',
    excerpt: 'Planning ICSE Robotics and Artificial Intelligence (Code 66) for Classes 9 & 10? Syllabus, assessment pattern, lab setup, Python and teacher support — end-to-end, mapped to CISCE.',
    content: '',
    cover_image: '/blog-assets/icse-code66/oll-code66-program-ecosystem.jpg',
    category: 'schools',
    author: 'OLL Curriculum Team',
    created_at: '2026-09-30T00:00:00Z',
  },
  {
    id: 'robosumo-build-guide',
    title: 'How to Build a RoboSumo Robot for Robotics Competitions: A Complete Step-by-Step Guide',
    slug: 'how-to-build-robosumo-robot-iit-bombay-techfest',
    excerpt: 'A national RoboSumo winner walks you through building a competition-ready sumo bot with ESP32, BTS7960 drivers and a 3S LiPo — plus full ESP32 code, wiring diagrams and OLL × TechFest IIT Bombay rules.',
    content: '',
    cover_image: '/blog-assets/robosumo/hero-robosumo-circuit-diagram.png',
    category: 'students',
    author: 'Pratyoosh · OLL × TechFest',
    created_at: '2026-09-29T00:00:00Z',
  },
  {
    id: '1',
    title: 'Why Robotics is Essential for Your Child\'s Future',
    slug: 'why-robotics-essential-child-future',
    excerpt: 'Discover how robotics education prepares children for the jobs of tomorrow and develops crucial 21st-century skills.',
    content: '',
    cover_image: 'https://images.unsplash.com/photo-1581091226825-a6a2a5aee158?w=800&h=400&fit=crop',
    category: 'parents',
    author: 'OLL Team',
    created_at: '2024-12-01T00:00:00Z',
  },
  {
    id: '2',
    title: 'Top 5 Coding Languages for Kids to Learn in 2025',
    slug: 'top-coding-languages-kids-2025',
    excerpt: 'A comprehensive guide to the best programming languages that kids can start learning today.',
    content: '',
    cover_image: 'https://images.unsplash.com/photo-1461749280684-dccba630e2f6?w=800&h=400&fit=crop',
    category: 'students',
    author: 'OLL Team',
    created_at: '2024-11-28T00:00:00Z',
  },
  {
    id: '3',
    title: 'How Schools Can Implement STEM Programs Successfully',
    slug: 'schools-implement-stem-programs',
    excerpt: 'A step-by-step guide for schools looking to introduce or enhance their STEM curriculum.',
    content: '',
    cover_image: 'https://images.unsplash.com/photo-1524178232363-1fb2b075b655?w=800&h=400&fit=crop',
    category: 'schools',
    author: 'OLL Team',
    created_at: '2024-11-25T00:00:00Z',
  },
  {
    id: '4',
    title: 'Becoming a STEM Educator: Career Guide',
    slug: 'becoming-stem-educator-guide',
    excerpt: 'Everything you need to know about starting a rewarding career as a STEM educator.',
    content: '',
    cover_image: 'https://images.unsplash.com/photo-1573497019940-1c28c88b4f3e?w=800&h=400&fit=crop',
    category: 'educators',
    author: 'OLL Team',
    created_at: '2024-11-20T00:00:00Z',
  },
];

const CATEGORIES = [
  { value: 'all', label: 'All' },
  { value: 'students', label: 'Students' },
  { value: 'parents', label: 'Parents' },
  { value: 'educators', label: 'Educators' },
  { value: 'schools', label: 'Schools' },
];

const BlogsPage = () => {
  const [blogs, setBlogs] = useState(DEFAULT_BLOGS);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetchBlogs();
  }, []);

  const fetchBlogs = async () => {
    setLoading(true);
    try {
      const response = await fetchClient.get(`${API}/blogs`);
      if (response.data.length > 0) {
        setBlogs(response.data);
      }
    } catch (error) {
      // Use default blogs
    } finally {
      setLoading(false);
    }
  };

  const filteredBlogs = blogs.filter(blog => {
    const matchesSearch = blog.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                         blog.excerpt.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = activeCategory === 'all' || blog.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

  return (
    <>
      <Helmet>
        <title>OLL Blog | Robotics, AI, Coding Education Tips & Insights</title>
        <meta name="description" content="Read expert articles on Robotics, AI, Coding, STEM education for kids. Tips for parents, educators & schools. Learn about future skills, career guidance & teaching methods." />
        <meta name="keywords" content="robotics blog, coding for kids tips, AI education articles, STEM education blog, entrepreneurship for students, skill development, parenting tech kids, teaching robotics, school STEM programs" />
        
        {/* Open Graph */}
        <meta property="og:type" content="website" />
        <meta property="og:url" content="https://oll.co/blogs" />
        <meta property="og:title" content="OLL Blog | Robotics, AI, Coding Education Tips & Insights" />
        <meta property="og:description" content="Expert articles on Robotics, AI, Coding & STEM education. Tips for students, parents, educators & schools." />
        <meta property="og:image" content="https://oll.co/og-image.png" />
        <meta property="og:site_name" content="OLL" />
        
        {/* Twitter */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="OLL Blog | Robotics, AI, Coding Education Tips" />
        <meta name="twitter:description" content="Expert articles on Robotics, AI, Coding & STEM education for kids and schools." />
        <meta name="twitter:image" content="https://oll.co/og-image.png" />
      </Helmet>
      
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50">
      <Navbar showBookDemo onBookDemo={() => window.location.href = '/student'} />

      {/* Main Content */}
      <main className="py-12 px-4">
        <div className="max-w-7xl mx-auto">
          {/* Hero */}
          <div className="text-center mb-8">
            <h1 className="text-3xl md:text-4xl font-bold text-[#1E3A5F] mb-4" style={{ fontFamily: 'Manrope, sans-serif' }}>
              OLL Blog
            </h1>
            <p className="text-slate-600 max-w-2xl mx-auto">
              Insights, tips, and updates on skill education for students, parents, educators, and schools.
            </p>
          </div>

          {/* Search & Filter */}
          <div className="flex flex-col md:flex-row gap-4 mb-8">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
              <Input
                placeholder="Search articles..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-12 h-12 bg-white border-slate-200 rounded-xl"
                data-testid="blog-search"
              />
            </div>
            <div className="flex gap-2 flex-wrap">
              {CATEGORIES.map(cat => (
                <button
                  key={cat.value}
                  onClick={() => setActiveCategory(cat.value)}
                  className={`px-4 py-2 rounded-full text-sm font-medium transition-all ${
                    activeCategory === cat.value
                      ? 'bg-[#1E3A5F] text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                  data-testid={`blog-category-${cat.value}`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          {/* Blog Grid */}
          {loading ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#D63031] mx-auto"></div>
            </div>
          ) : filteredBlogs.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-slate-500">No articles found matching your search.</p>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredBlogs.map((blog) => (
                <Link 
                  key={blog.id} 
                  to={`/blogs/${blog.slug}`}
                  className="glass-card rounded-2xl overflow-hidden hover:shadow-xl transition-shadow group"
                  data-testid={`blog-card-${blog.slug}`}
                >
                  <div className="aspect-video overflow-hidden">
                    <img 
                      src={blog.cover_image} 
                      alt={blog.title}
                      className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                    />
                  </div>
                  <div className="p-6">
                    <div className="flex items-center gap-4 text-sm text-slate-500 mb-3">
                      <span className="px-3 py-1 rounded-full bg-[#1E3A5F]/10 text-[#1E3A5F] text-xs font-medium capitalize">
                        {blog.category}
                      </span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-4 h-4" />
                        {format(new Date(blog.created_at), 'MMM d, yyyy')}
                      </span>
                    </div>
                    <h2 className="text-lg font-semibold text-[#1E3A5F] mb-2 line-clamp-2 group-hover:text-[#D63031] transition-colors" style={{ fontFamily: 'Manrope, sans-serif' }}>
                      {blog.title}
                    </h2>
                    <p className="text-slate-600 text-sm line-clamp-2 mb-4">
                      {blog.excerpt}
                    </p>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm text-slate-500">
                        <User className="w-4 h-4" /> {blog.author}
                      </span>
                      <span className="text-[#D63031] font-medium text-sm flex items-center gap-1 group-hover:gap-2 transition-all">
                        Read <ArrowRight className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </main>

      <BlogSuccessStories />

      <Footer />
    </div>
    </>
  );
};

export default BlogsPage;
